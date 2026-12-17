import React from 'react';
import { MessageCircleHeart } from 'lucide-react';

/** The leaf mark: the app icon's shape (two round corners, two tips) with its glyph. */
export function LeafMark({ size = 'lg' }: { size?: 'md' | 'lg' }) {
  return <span className={'auth-mark auth-mark--' + size} aria-hidden="true"><MessageCircleHeart /></span>;
}

/** The frame shared by sign-in, first-run setup and the setup-link screens (docs/DESIGN.md §4
 * Sign-in). One column on phones and tablets; from 1024px a quiet leaf panel sits at
 * inline-start. Follows the device scheme: nothing here is pinned to light. */
export function AuthLayout({ children, footer, labelledBy }: { children: React.ReactNode; footer?: React.ReactNode; labelledBy?: string }) {
  return <main className="auth" data-theme="mint" aria-labelledby={labelledBy}>
    <div className="auth__art" aria-hidden="true">
      <span className="auth__leaf auth__leaf--one">קצת מילים.<br />הרבה ביחד.</span>
      <span className="auth__leaf auth__leaf--two">איזה כיף שנפגשים כאן</span>
      <span className="auth__leaf auth__leaf--three" />
    </div>
    <div className="auth__column">
      <div className="auth__panel">
        <LeafMark />
        {children}
      </div>
      {footer && <footer className="auth__foot">{footer}</footer>}
    </div>
  </main>;
}
