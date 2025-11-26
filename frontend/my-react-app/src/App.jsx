import React, { useState, useRef, useCallback, useEffect } from 'react';
import { RefreshCcw, UserPlus, Fingerprint, Camera, Upload, XCircle, CheckCircle, AlertTriangle } from 'lucide-react';

const API_BASE_URL = 'http://127.0.0.1:5000'; // Flask backend URL

// Main Application Component
const App = () => {
  const [activeTab, setActiveTab] = useState('register'); // 'register' or 'verify'
  const [imageSrc, setImageSrc] = useState(null);
  const [status, setStatus] = useState({ message: 'Ready', type: 'info' });
  const [isLoading, setIsLoading] = useState(false);
  const [webcamEnabled, setWebcamEnabled] = useState(false);

  const [name, setName] = useState('');
  const [sceneText, setSceneText] = useState('A person sitting in a classroom.');
  const [emotionText, setEmotionText] = useState('Neutral and attentive.');

  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const fileInputRef = useRef(null);

  // --- Utility Functions ---

  const setStatusMessage = (message, type = 'info', duration = 5000) => {
    setStatus({ message, type });
    if (duration > 0) {
      setTimeout(() => setStatus({ message: 'Ready', type: 'info' }), duration);
    }
  };

  // --- Webcam/Image Handling ---

  useEffect(() => {
    // Start webcam stream when the component mounts or when needed
    if (!webcamEnabled && !imageSrc) {
      enableWebcam();
    }
    // Cleanup function to stop the stream
    return () => {
      const video = videoRef.current;
      if (video && video.srcObject) {
        video.srcObject.getTracks().forEach(track => track.stop());
      }
    };
  }, [webcamEnabled, imageSrc]); // Depend on webcamEnabled and imageSrc to control lifecycle

  const enableWebcam = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 480, height: 480, facingMode: 'user' } });
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        setWebcamEnabled(true);
      }
    } catch (err) {
      console.error("Error accessing webcam: ", err);
      setStatusMessage('Error accessing webcam. Please ensure permissions are granted.', 'error', 10000);
      setWebcamEnabled(false);
    }
  };

  const capture = useCallback(() => {
    if (videoRef.current && canvasRef.current) {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      
      // Set canvas dimensions to match video stream
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      
      const context = canvas.getContext('2d');
      // Draw the current video frame onto the canvas
      context.drawImage(video, 0, 0, canvas.width, canvas.height);

      // Convert canvas content to base64 image data (PNG format)
      const image = canvas.toDataURL('image/png');
      setImageSrc(image);
      
      // Stop the video stream when the image is captured
      if (video.srcObject) {
        video.srcObject.getTracks().forEach(track => track.stop());
      }
      setWebcamEnabled(false);
      setStatusMessage('Image captured. Ready to submit.', 'info', 0);
    }
  }, []);

  const handleFileChange = (event) => {
    const file = event.target.files[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => {
        setImageSrc(reader.result);
        // Stop webcam if an image is uploaded
        const video = videoRef.current;
        if (video && video.srcObject) {
          video.srcObject.getTracks().forEach(track => track.stop());
        }
        setWebcamEnabled(false);
        setStatusMessage('Image uploaded. Ready to submit.', 'info', 0);
      };
      reader.readAsDataURL(file);
    }
  };

  const handleRecapture = () => {
    setImageSrc(null);
    setStatusMessage('Ready', 'info');
    enableWebcam();
  };

  // --- API Handlers ---

  const handleRegistration = async () => {
    if (!name || !imageSrc) {
      setStatusMessage('Please provide a name and capture/upload an image.', 'error');
      return;
    }
    
    setIsLoading(true);
    setStatusMessage('Registering attendee, computing HICF vector...', 'info', 0);

    try {
      const response = await fetch(`${API_BASE_URL}/register_attendee`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          image: imageSrc,
          scene_text: sceneText,
          emotion_text: emotionText,
        }),
      });

      const result = await response.json();

      if (response.ok && result.status === 'success') {
        setStatusMessage(result.message, 'success');
        setName('');
        setImageSrc(null);
        enableWebcam(); // Restart webcam for next user
      } else {
        setStatusMessage(`Registration Failed: ${result.message}`, 'error', 10000);
      }
    } catch (error) {
      setStatusMessage(`Network Error: Could not connect to the backend server. Is 'python backend/app.py' running?`, 'error', 15000);
    } finally {
      setIsLoading(false);
    }
  };

  const handleVerification = async () => {
    if (!imageSrc) {
      setStatusMessage('Please capture/upload an image for verification.', 'error');
      return;
    }

    setIsLoading(true);
    setStatusMessage('Verifying identity, computing HICF vector and searching database...', 'info', 0);

    try {
      const response = await fetch(`${API_BASE_URL}/verify_attendance`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          image: imageSrc,
          scene_text: sceneText,
          emotion_text: emotionText,
        }),
      });

      const result = await response.json();

      if (response.ok) {
        if (result.status === 'success') {
          setStatusMessage(`${result.message} (Similarity: ${(result.similarity * 100).toFixed(2)}%)`, 'success', 10000);
        } else if (result.status === 'failure') {
          setStatusMessage(`${result.message} Best match: ${result.best_match_name} (Similarity: ${(result.similarity * 100).toFixed(2)}%)`, 'warning', 15000);
        } else {
          setStatusMessage(`Verification Error: ${result.message}`, 'error', 10000);
        }
      } else {
        setStatusMessage(`Verification Failed (HTTP ${response.status}): ${result.message}`, 'error', 10000);
      }
    } catch (error) {
      setStatusMessage(`Network Error: Could not connect to the backend server. Is 'python backend/app.py' running?`, 'error', 15000);
    } finally {
      setIsLoading(false);
      setImageSrc(null);
      enableWebcam(); // Restart webcam for next verification attempt
    }
  };

  // --- UI Helper Components ---
  const StatusAlert = ({ status }) => {
    const baseClasses = "flex items-center p-3 rounded-xl border font-medium transition-all duration-300";
    let icon, colorClasses;

    switch (status.type) {
      case 'success':
        icon = <CheckCircle className="w-5 h-5 mr-3" />;
        colorClasses = "bg-green-100 border-green-400 text-green-800";
        break;
      case 'error':
        icon = <XCircle className="w-5 h-5 mr-3" />;
        colorClasses = "bg-red-100 border-red-400 text-red-800";
        break;
      case 'warning':
        icon = <AlertTriangle className="w-5 h-5 mr-3" />;
        colorClasses = "bg-yellow-100 border-yellow-400 text-yellow-800";
        break;
      case 'loading':
      case 'info':
      default:
        icon = status.type === 'loading' ? <RefreshCcw className="w-5 h-5 mr-3 animate-spin" /> : <Fingerprint className="w-5 h-5 mr-3" />;
        colorClasses = "bg-blue-100 border-blue-400 text-blue-800";
    }

    return (
      <div className={`${baseClasses} ${colorClasses} shadow-md`}>
        {icon}
        <span>{status.message}</span>
      </div>
    );
  };

  const ActionButton = ({ onClick, disabled, icon: Icon, text, color }) => (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`flex items-center justify-center px-6 py-3 font-semibold text-white rounded-xl shadow-lg transition-all duration-200 
        ${disabled ? 'bg-gray-400 cursor-not-allowed' : `${color} hover:shadow-xl hover:scale-[1.02] active:scale-[0.98]`}
        `}
    >
      <Icon className="w-5 h-5 mr-2" />
      {text}
    </button>
  );

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col items-center p-4 sm:p-8 font-['Inter']">
      <header className="text-center mb-8">
        <h1 className="text-4xl font-extrabold text-gray-900 mb-2 flex items-center justify-center">
          HICF Attendance System <Fingerprint className="w-8 h-8 ml-3 text-indigo-600" />
        </h1>
        <p className="text-gray-600 text-lg">Identity verification using High-Identity Consistency Fusion (HICF) Embedding.</p>
      </header>

      <div className="w-full max-w-4xl bg-white rounded-3xl shadow-2xl p-6 sm:p-10 border border-gray-100">
        
        {/* Tab Navigation */}
        <div className="flex justify-center mb-8 border-b border-gray-200">
          <button
            className={`py-3 px-6 text-lg font-semibold rounded-t-xl transition-colors duration-200 flex items-center ${
              activeTab === 'register' ? 'text-indigo-600 border-b-4 border-indigo-600' : 'text-gray-500 hover:text-indigo-600'
            }`}
            onClick={() => { setActiveTab('register'); handleRecapture(); }}
          >
            <UserPlus className="w-5 h-5 mr-2" /> Register Attendee
          </button>
          <button
            className={`py-3 px-6 text-lg font-semibold rounded-t-xl transition-colors duration-200 flex items-center ${
              activeTab === 'verify' ? 'text-indigo-600 border-b-4 border-indigo-600' : 'text-gray-500 hover:text-indigo-600'
            }`}
            onClick={() => { setActiveTab('verify'); handleRecapture(); }}
          >
            <Fingerprint className="w-5 h-5 mr-2" /> Take Attendance (Verify)
          </button>
        </div>

        {/* Content Area */}
        <div className="flex flex-col lg:flex-row gap-8">
          
          {/* A. Image Input and Capture */}
          <div className="w-full lg:w-1/2">
            <h2 className="text-2xl font-bold text-gray-800 mb-4">{activeTab === 'register' ? '1. Capture Registration Image' : '1. Capture Verification Image'}</h2>
            
            <div className="bg-gray-800 rounded-xl overflow-hidden shadow-xl border-4 border-gray-700 aspect-square w-full max-w-md mx-auto relative">
              {imageSrc ? (
                <img src={imageSrc} alt="Captured or Uploaded" className="w-full h-full object-cover" />
              ) : (
                <>
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    className={`w-full h-full object-cover ${webcamEnabled ? '' : 'hidden'}`}
                  />
                  <canvas ref={canvasRef} className="hidden" /> 
                  {!webcamEnabled && (
                    <div className="absolute inset-0 flex items-center justify-center text-white text-lg bg-gray-900/70">
                        Webcam not active. Click 'Capture Photo' or 'Upload Image'.
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="flex justify-center space-x-4 mt-6">
              {!imageSrc && webcamEnabled && (
                <ActionButton 
                  onClick={capture} 
                  disabled={isLoading} 
                  icon={Camera} 
                  text="Capture Photo" 
                  color="bg-indigo-500"
                />
              )}
              {imageSrc && (
                <ActionButton 
                  onClick={handleRecapture} 
                  disabled={isLoading} 
                  icon={RefreshCcw} 
                  text="Recapture" 
                  color="bg-yellow-500"
                />
              )}
              <ActionButton 
                onClick={() => fileInputRef.current.click()} 
                disabled={isLoading} 
                icon={Upload} 
                text="Upload Image" 
                color="bg-green-500"
              />
              <input 
                type="file" 
                ref={fileInputRef} 
                onChange={handleFileChange} 
                accept="image/*" 
                className="hidden" 
              />
            </div>
          </div>

          {/* B. Metadata & Action */}
          <div className="w-full lg:w-1/2">
            <h2 className="text-2xl font-bold text-gray-800 mb-4">{activeTab === 'register' ? '2. Attendee Details & HICF Context' : '2. Contextual Data & Action'}</h2>

            <div className="space-y-6">
              {activeTab === 'register' && (
                <div className="w-full">
                  <label htmlFor="name" className="block text-sm font-medium text-gray-700 mb-1">Attendee Full Name</label>
                  <input
                    type="text"
                    id="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="E.g., Jane Doe"
                    className="w-full p-3 border border-gray-300 rounded-xl focus:ring-indigo-500 focus:border-indigo-500 shadow-sm"
                    disabled={isLoading}
                  />
                </div>
              )}
              
              <div className="w-full">
                <label htmlFor="scene" className="block text-sm font-medium text-gray-700 mb-1">Context Text (Scene/Background)</label>
                <textarea
                  id="scene"
                  value={sceneText}
                  onChange={(e) => setSceneText(e.target.value)}
                  placeholder="Describe the background environment. E.g., 'A person standing in an office lobby.'"
                  rows="3"
                  className="w-full p-3 border border-gray-300 rounded-xl focus:ring-indigo-500 focus:border-indigo-500 shadow-sm"
                  disabled={isLoading}
                />
                <p className="text-xs text-gray-500 mt-1">This forms the **Context (C)** part of your HICF vector.</p>
              </div>

              <div className="w-full">
                <label htmlFor="emotion" className="block text-sm font-medium text-gray-700 mb-1">Emotion Text (Facial Expression)</label>
                <textarea
                  id="emotion"
                  value={emotionText}
                  onChange={(e) => setEmotionText(e.target.value)}
                  placeholder="Describe the facial expression. E.g., 'Smiling brightly with a wave.'"
                  rows="3"
                  className="w-full p-3 border border-gray-300 rounded-xl focus:ring-indigo-500 focus:border-indigo-500 shadow-sm"
                  disabled={isLoading}
                />
                <p className="text-xs text-gray-500 mt-1">This forms the **Emotion (E)** part of your HICF vector.</p>
              </div>

              {/* Status & Action */}
              <StatusAlert status={isLoading ? { message: status.message, type: 'loading' } : status} />

              {activeTab === 'register' ? (
                <ActionButton 
                  onClick={handleRegistration} 
                  disabled={isLoading || !imageSrc || !name} 
                  icon={UserPlus} 
                  text="Submit Registration" 
                  color="bg-indigo-600"
                />
              ) : (
                <ActionButton 
                  onClick={handleVerification} 
                  disabled={isLoading || !imageSrc} 
                  icon={Fingerprint} 
                  text="Verify Attendance" 
                  color="bg-purple-600"
                />
              )}
            </div>
          </div>
        </div>

        <footer className="mt-10 pt-6 border-t border-gray-200 text-center text-sm text-gray-500">
            {/* The math formula was incorrectly interpreted by React. Escaping the dollar signs now. */}
            <p><strong>HICF Formula:</strong> $\text{'HICF'} = \alpha \cdot \text{'Identity'} + \beta \cdot \text{'Context'} + \gamma \cdot \text{'Emotion'}$</p>
            <p>Backend API: {API_BASE_URL}</p>
        </footer>
      </div>
    </div>
  );
};

export default App;