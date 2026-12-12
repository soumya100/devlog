import React from 'react';
import { ToastContainer, Slide } from 'react-toastify';
import { Check, X, Info, AlertTriangle, AlertCircle, Loader2 } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import 'react-toastify/dist/ReactToastify.css';

export function ToastStatusIcon({ type, isLoading }) {
  const Icon = isLoading ? Loader2 : ({
    success: Check,
    error: AlertCircle,
    warning: AlertTriangle,
    info: Info,
  }[type] || Info);
  return (
    <span className={`devlog-toast-icon${isLoading ? ' devlog-toast-icon--loading' : ''}`} aria-hidden="true">
      <Icon size={18} strokeWidth={2} focusable="false" />
    </span>
  );
}

export function ToastCloseButton({ closeToast }) {
  return (
    <button type="button" className="devlog-toast-close" aria-label="Dismiss notification"
      onClick={event => { event.stopPropagation(); closeToast(); }}>
      <X size={16} strokeWidth={1.8} aria-hidden="true" focusable="false" />
    </button>
  );
}

export default function ThemedToastContainer() {
  const { theme } = useTheme();
  return (
    <ToastContainer
      className="devlog-toast-container"
      toastClassName="devlog-toast"
      position="bottom-right"
      transition={Slide}
      autoClose={3500}
      hideProgressBar={false}
      newestOnTop
      closeOnClick
      rtl={false}
      pauseOnFocusLoss
      draggable
      pauseOnHover
      icon={ToastStatusIcon}
      closeButton={ToastCloseButton}
      theme={theme === 'dark' ? 'dark' : 'light'}
    />
  );
}
