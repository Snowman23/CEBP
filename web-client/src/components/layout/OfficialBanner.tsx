import React from 'react';
import { Landmark } from 'lucide-react';

export const OfficialBanner: React.FC = () => {
  return (
    <div className="gov-banner">
      <span className="gov-banner-left">
        <Landmark size={12} color="var(--citron-text)" aria-hidden="true" />
        <span>Public Transit Operations Portal · Telemetry &amp; Worker Control</span>
      </span>
      <span className="mono" style={{ color: 'var(--text-muted)', fontSize: 10.5 }}>
        TRANSITOPS · TFNSW / TFL / HSL / MTA
      </span>
    </div>
  );
};
