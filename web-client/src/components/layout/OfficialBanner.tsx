import React from 'react';
import { Landmark } from 'lucide-react';

export const OfficialBanner: React.FC = () => {
  return (
    <div className="gov-banner" role="banner">
      <span className="gov-banner-left">
        <Landmark size={13} color="var(--citron-text)" />
        <span>Public Transit Operations Portal · Telemetry &amp; Worker Control</span>
      </span>
      <span className="mono" style={{ color: 'var(--text-muted)' }}>
        TRANSITOPS · TFNSW / TFL / HSL / MTA
      </span>
    </div>
  );
};
