import React from 'react';
import { useSocket } from '../context/SocketContext';
import { Bell } from 'lucide-react';
import { ToastCloseButton } from './ThemedToastContainer';
import { Link } from 'react-router-dom';

const NotificationToast = () => {
  const { notifications, dismissNotification } = useSocket();

  if (!notifications || notifications.length === 0) return null;

  return (
    <div className="toast-container">
      {notifications.map((n) => (
        <div key={n.id} className="toast" role="status">
          <span className="devlog-toast-icon" aria-hidden="true"><Bell size={18} strokeWidth={2} /></span>

          <div className="devlog-toast-content">
            <div className="devlog-toast-title">{n.title}</div>
            <div className="devlog-toast-description">{n.message}</div>
            {n.data?.slug && (
              <Link
                to={`/posts/${n.data.slug}`}
                onClick={() => dismissNotification(n.id)}
                className="devlog-toast-link"
              >
                Read Article →
              </Link>
            )}
          </div>

          <ToastCloseButton closeToast={() => dismissNotification(n.id)} />
        </div>
      ))}
    </div>
  );
};

export default NotificationToast;
