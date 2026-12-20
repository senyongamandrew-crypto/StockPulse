import { useEffect, useState } from 'react';

export interface OnlineStatus {
  isOnline: boolean;
  isPersisted: boolean | null;
}

export function useOnlineStatus(): OnlineStatus {
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isPersisted, setIsPersisted] = useState<boolean | null>(null);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    if (navigator.storage?.persisted) {
      navigator.storage
        .persisted()
        .then((val) => setIsPersisted(val))
        .catch(() => setIsPersisted(null));
    }

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return { isOnline, isPersisted };
}
