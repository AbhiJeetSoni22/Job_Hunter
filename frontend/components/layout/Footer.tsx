"use client";

import { useAuth } from "@/components/auth/AuthContext";

export function Footer() {
  const { user } = useAuth();
  return (
    <footer className="site-footer">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="footer-brand">
          <svg viewBox="0 0 32 32" width="28" height="28" aria-hidden="true">
            <circle cx="16" cy="16" r="15" fill="currentColor" />
            <path d="M25 6L19 19L6 25L12 12Z" fill="var(--color-surface)" />
            <circle cx="15.5" cy="15.5" r="2.6" fill="currentColor" />
          </svg>
          Job Hunter
          <small>© {new Date().getFullYear()}</small>
        </div>
        {user && (
          <nav aria-label="Footer">
            {[
              { href: "/jobs", label: "Jobs" },
              { href: "/profile", label: "Candidate profile" },
              { href: "/resume", label: "Resume" },
            ].map(({ href, label }) => <a key={href} href={href}>{label}</a>)}
          </nav>
        )}
        <a href="#page-top" className="footer-top">Back to top <span aria-hidden="true">↑</span></a>
      </div>
    </footer>
  );
}
