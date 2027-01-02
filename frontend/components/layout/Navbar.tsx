"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { NavbarAuth } from "@/components/auth/NavbarAuth";

const NAV_LINKS = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/jobs", label: "Jobs" },
  { href: "/profile", label: "Candidate profile" },
  { href: "/resume", label: "Resume" },
  { href: "/resume-review", label: "Resume Review" },
];

export function Navbar() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const pathname = usePathname();
  const workspace = NAV_LINKS.some(({ href }) => pathname === href || pathname.startsWith(href + "/"));
  const [night, setNight] = useState(false);
  useEffect(() => {
    setNight(document.documentElement.dataset.workspaceTheme === "dark");
  }, []);

  function toggleTheme() {
    const next = document.documentElement.dataset.workspaceTheme === "dark" ? "light" : "dark";
    document.documentElement.dataset.workspaceTheme = next;
    setNight(next === "dark");
    try {
      localStorage.setItem("jh-theme", next);
    } catch {
      // Private browsing may allow only an in-memory preference.
    }
  }

  // Scroll detection for glassmorphism
  useEffect(() => {
    const handleScroll = () => {
      setScrolled(window.scrollY > 20);
    };
    handleScroll();
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  // Close mobile menu whenever route changes
  useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

  // Lock body scroll when mobile menu is open on small viewports
  useEffect(() => {
    if (mobileMenuOpen) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [mobileMenuOpen]);

  return (
    <header
      data-workspace={workspace || undefined}
      style={{
        background: scrolled ? undefined : "var(--color-surface)",
        borderBottom: scrolled ? undefined : "1px solid var(--color-border)",
        transition: "background-color 200ms ease, border-color 200ms ease, backdrop-filter 200ms ease",
      }}
      className={`sticky top-0 z-40 ${scrolled ? "nav-glass" : ""}`}
    >
      <nav className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between">
        {/* Brand Logo */}
        <Link
          href="/"
          className="flex items-center gap-2.5 font-semibold tracking-tight group"
          style={{ color: "var(--color-text)" }}
        >
          <span
            className="w-7 h-7 rounded flex items-center justify-center text-xs font-bold transition-transform group-hover:scale-105"
            style={{
              background: "var(--color-accent)",
              color: "#F5F1E8",
              border: "1px solid var(--color-accent-border)",
              boxShadow: "0 0 10px rgba(143, 23, 51, 0.4)",
            }}
          >
            {workspace ? (
              <svg viewBox="0 0 32 32" width="32" height="32" aria-hidden="true">
                <circle cx="16" cy="16" r="15" fill="var(--jh-rose)" />
                <path d="M25 6L19 19L6 25L12 12Z" fill="var(--color-surface)" />
                <circle cx="15.5" cy="15.5" r="2.6" fill="var(--jh-rose)" />
              </svg>
            ) : "AI"}
          </span>
          <span className="text-sm sm:text-base font-bold tracking-tight">
            {workspace ? "Job Hunter" : "Internship Hunter"}
          </span>
        </Link>

        {workspace && (
          <button type="button" onClick={toggleTheme} className="jh-theme cursor-pointer"
            aria-label={night ? "Switch to light mode" : "Switch to dark mode"}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              {night ? <><circle cx="12" cy="12" r="4"/><path d="M12 1v3m0 16v3M1 12h3m16 0h3M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2"/></> :
                <path d="M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z"/>}
            </svg>
          </button>
        )}
        {/* Use browser navigation for workspace tabs so a stalled route prefetch
            cannot block switching pages. */}
        <div className="hidden min-[1051px]:flex items-center">
          <ul className="flex items-center gap-1">
            {NAV_LINKS.map(({ href, label }) => {
              const isActive = pathname === href || pathname.startsWith(href + "/");
              return (
                <li key={href}>
                  <a
                    href={href}
                    aria-current={isActive ? "page" : undefined}
                    className="px-3 py-1.5 rounded-md text-sm transition-colors"
                    style={{
                      color: isActive ? "var(--color-text)" : "var(--color-subtle)",
                      background: isActive ? "var(--color-surface-hover)" : "transparent",
                      border: isActive ? "1px solid var(--color-border)" : "1px solid transparent",
                      fontWeight: isActive ? 600 : 400,
                    }}
                  >
                    {label}
                  </a>
                </li>
              );
            })}
          </ul>
          <NavbarAuth />
        </div>

        {/* Mobile Hamburger Toggle Button */}
        <div className="min-[1051px]:hidden flex items-center">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            aria-expanded={mobileMenuOpen}
            aria-label="Toggle navigation menu"
            className="p-2 rounded-md transition-colors"
            style={{
              color: "var(--color-text)",
              background: mobileMenuOpen ? "var(--color-surface-hover)" : "transparent",
              border: "1px solid var(--color-border)",
            }}
          >
            <svg
              className="w-5 h-5"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              {mobileMenuOpen ? (
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              ) : (
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
              )}
            </svg>
          </button>
        </div>
      </nav>

      {/* Mobile Drawer Navigation */}
      {mobileMenuOpen && (
        <div
          className="min-[1051px]:hidden border-t px-4 pt-3 pb-5 flex flex-col gap-3 fade-up"
          style={{
            background: "var(--color-bg)",
            borderColor: "var(--color-border)",
            boxShadow: "0 10px 25px -5px rgba(0, 0, 0, 0.8)",
          }}
        >
          <ul className="flex flex-col gap-1">
            {NAV_LINKS.map(({ href, label }) => {
              const isActive = pathname === href || pathname.startsWith(href + "/");
              return (
                <li key={href}>
                  <a
                    href={href}
                    aria-current={isActive ? "page" : undefined}
                    onClick={() => setMobileMenuOpen(false)}
                    className="flex items-center px-3 py-2.5 rounded-md text-sm transition-colors"
                    style={{
                      color: isActive ? "var(--color-text)" : "var(--color-subtle)",
                      background: isActive ? "var(--color-surface)" : "transparent",
                      border: isActive ? "1px solid var(--color-border)" : "1px solid transparent",
                      fontWeight: isActive ? 600 : 400,
                    }}
                  >
                    {label}
                  </a>
                </li>
              );
            })}
          </ul>

          <NavbarAuth onAction={() => setMobileMenuOpen(false)} isMobile />
        </div>
      )}
    </header>
  );
}
