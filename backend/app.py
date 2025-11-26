import json
import os
import tempfile
import base64
from io import BytesIO
from PIL import Image
from flask import Flask, request, jsonify
from flask_cors import CORS
from deepface import DeepFace
from sentence_transformers import SentenceTransformer
import numpy as np
from sklearn.metrics.pairwise import cosine_similarity

# --- Configuration ---
app = Flask(__name__)
# IMPORTANT: Allow CORS for frontend running on a different port/host
CORS(app) 
EMBEDDINGS_FILE = 'embeddings.json'
SIMILARITY_THRESHOLD = 0.65  # Threshold for face verification

# --- Initialize Models (Load once at startup) ---
# DeepFace will lazily load Facenet512 on first call, but we load text model explicitly
try:
    TEXT_MODEL = SentenceTransformer("all-MiniLM-L6-v2")
    print("Text model loaded successfully.")
except Exception as e:
    print(f"Error loading text model: {e}")
    TEXT_MODEL = None

# --- Utility Functions ---

def load_embeddings():
    """Load the embeddings database from file."""
    if not os.path.exists(EMBEDDINGS_FILE):
        return {}
    with open(EMBEDDINGS_FILE, 'r') as f:
        # Convert list representation of numpy arrays back to numpy arrays
        data = json.load(f)
        for user_id, record in data.items():
            record['embedding'] = np.array(record['embedding'], dtype=np.float32)
        return data

def save_embeddings(embeddings_db):
    """Save the embeddings database to file."""
    # Convert numpy arrays to lists for JSON serialization
    serializable_db = {
        user_id: {
            'name': record['name'],
            'embedding': record['embedding'].tolist()
        }
        for user_id, record in embeddings_db.items()
    }
    with open(EMBEDDINGS_FILE, 'w') as f:
        json.dump(serializable_db, f, indent=4)

# --- HICF Embedding Logic (Provided by User) ---

def compute_hicf_vector(image_path, scene_text, emotion_text, alpha=0.7, beta=0.15, gamma=0.15):
    """
    Compute the HICF (High-Identity Consistency Fusion) vector as:
    HICF = α * Identity + β * Context + γ * Emotion
    """
    if TEXT_MODEL is None:
        raise Exception("Text model not initialized.")

    # ---- (1) Identity Vector ----
    try:
        identity_vec = DeepFace.represent(
            img_path=image_path,
            model_name="Facenet512",
            enforce_detection=True  # Enforce detection is safer for verification
        )[0]['embedding']
        identity_vec = np.array(identity_vec, dtype=np.float32)
    except Exception as e:
        print(f"DeepFace error: {e}")
        raise ValueError("Face could not be detected in the image.")

    id_dim = identity_vec.shape[0]

    # ---- (2) Context + Emotion Vectors ----
    context_vec = np.array(TEXT_MODEL.encode(scene_text), dtype=np.float32)
    emotion_vec = np.array(TEXT_MODEL.encode(emotion_text), dtype=np.float32)

    # ---- Resize (pad or truncate) to match identity vector ----
    def resize_vector(vec, target_dim):
        v = np.zeros(target_dim, dtype=np.float32)
        size = min(len(vec), target_dim)
        v[:size] = vec[:size]
        return v

    context_vec = resize_vector(context_vec, id_dim)
    emotion_vec = resize_vector(emotion_vec, id_dim)

    # ---- Normalize all ----
    def normalize(v):
        norm = np.linalg.norm(v)
        return v / norm if norm != 0 else v

    identity_vec, context_vec, emotion_vec = map(normalize, [identity_vec, context_vec, emotion_vec])

    # ---- Weighted Fusion ----
    hicf_vec = alpha * identity_vec + beta * context_vec + gamma * emotion_vec
    hicf_vec = normalize(hicf_vec)

    return hicf_vec

def process_base64_image(base64_string):
    """Decodes a base64 string to a temporary image file path."""
    # Remove data URI prefix if present
    if "base64," in base64_string:
        base64_string = base64_string.split("base64,")[1]

    img_data = base64.b64decode(base64_string)
    image = Image.open(BytesIO(img_data))
    
    # Save to a temporary file, ensuring it's not a temporary folder name
    temp_file_path = os.path.join(tempfile.gettempdir(), next(tempfile._get_candidate_names()) + '.png')
    image.save(temp_file_path, 'PNG')
    return temp_file_path


# --- API Endpoints ---

@app.route('/register_attendee', methods=['POST'])
def register_attendee():
    """Endpoint for adding a new attendee to the database."""
    data = request.json
    name = data.get('name')
    image_b64 = data.get('image')
    scene_text = data.get('scene_text', 'A person in a room.')
    emotion_text = data.get('emotion_text', 'Neutral expression.')

    if not name or not image_b64:
        return jsonify({'status': 'error', 'message': 'Missing name or image data.'}), 400

    temp_path = None
    try:
        temp_path = process_base64_image(image_b64)
        
        # 1. Compute HICF Vector
        hicf_vec = compute_hicf_vector(temp_path, scene_text, emotion_text)
        
        # 2. Load and Update Database
        embeddings_db = load_embeddings()
        user_id = name.replace(" ", "_").lower()
        
        embeddings_db[user_id] = {
            'name': name,
            'embedding': hicf_vec
        }
        
        save_embeddings(embeddings_db)
        
        return jsonify({
            'status': 'success',
            'message': f'Attendee "{name}" registered successfully with HICF embedding.',
            'user_id': user_id
        })

    except ValueError as e:
        return jsonify({'status': 'error', 'message': str(e)}), 400
    except Exception as e:
        print(f"Registration Error: {e}")
        return jsonify({'status': 'error', 'message': f'An internal error occurred during registration: {e}'}), 500
    finally:
        if temp_path and os.path.exists(temp_path):
            os.remove(temp_path)


@app.route('/verify_attendance', methods=['POST'])
def verify_attendance():
    """Endpoint for verifying an attendee's identity."""
    data = request.json
    image_b64 = data.get('image')
    scene_text = data.get('scene_text', 'A person in a room.')
    emotion_text = data.get('emotion_text', 'Neutral expression.')

    if not image_b64:
        return jsonify({'status': 'error', 'message': 'Missing image data.'}), 400

    temp_path = None
    try:
        temp_path = process_base64_image(image_b64)
        
        # 1. Compute HICF Vector for verification image
        verification_vec = compute_hicf_vector(temp_path, scene_text, emotion_text)
        
        # 2. Load Database
        embeddings_db = load_embeddings()
        if not embeddings_db:
            return jsonify({'status': 'error', 'message': 'Attendance database is empty. Please register attendees first.'}), 404

        # 3. Compare with all database entries
        best_match = None
        max_similarity = -1
        
        db_embeddings = [record['embedding'] for record in embeddings_db.values()]
        db_names = [record['name'] for record in embeddings_db.values()]
        
        # Reshape for cosine_similarity: (1, N) for verification vec and (M, N) for database
        verification_vec_reshaped = verification_vec.reshape(1, -1)
        db_embeddings_matrix = np.array(db_embeddings)
        
        # Calculate cosine similarity between the verification image and all database images
        similarities = cosine_similarity(verification_vec_reshaped, db_embeddings_matrix)[0]
        
        # Find the best match
        best_index = np.argmax(similarities)
        max_similarity = similarities[best_index]
        best_match_name = db_names[best_index]

        if max_similarity >= SIMILARITY_THRESHOLD:
            # Match found
            return jsonify({
                'status': 'success',
                'message': f'Verification successful! Welcome, {best_match_name}.',
                'attendee_name': best_match_name,
                'similarity': float(max_similarity)
            })
        else:
            # No match
            return jsonify({
                'status': 'failure',
                'message': 'Verification failed. No match found above the similarity threshold.',
                'best_match_name': best_match_name,
                'similarity': float(max_similarity)
            })

    except ValueError as e:
        return jsonify({'status': 'error', 'message': str(e)}), 400
    except Exception as e:
        print(f"Verification Error: {e}")
        return jsonify({'status': 'error', 'message': f'An internal error occurred during verification: {e}'}), 500
    finally:
        if temp_path and os.path.exists(temp_path):
            os.remove(temp_path)

if __name__ == '__main__':
    # Initialize the embeddings file if it doesn't exist
    if not os.path.exists(EMBEDDINGS_FILE):
        with open(EMBEDDINGS_FILE, 'w') as f:
            f.write('{}')
    
    # Run the server on port 5000 (standard for Flask)
    # The React frontend will assume this port.
    app.run(debug=True, port=5000)