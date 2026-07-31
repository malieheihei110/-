import type { SVGProps } from "react";

export type AppIconName =
  | "activity"
  | "approval"
  | "arrow-left"
  | "arrow-right"
  | "audit"
  | "bell"
  | "book"
  | "check"
  | "chevron-down"
  | "close"
  | "dashboard"
  | "download"
  | "file"
  | "filter"
  | "help"
  | "menu"
  | "plus"
  | "project"
  | "quote"
  | "refresh"
  | "rules"
  | "search"
  | "settings"
  | "shield"
  | "template"
  | "users";

type AppIconProps = SVGProps<SVGSVGElement> & {
  name: AppIconName;
};

export function AppIcon({ name, ...props }: AppIconProps) {
  const paths: Record<AppIconName, React.ReactNode> = {
    activity: (
      <path d="M3 12h4l2.2-5 4.1 10 2.2-5H21" />
    ),
    approval: (
      <>
        <path d="M9 11l2 2 4-5" />
        <path d="M6 3h12a2 2 0 012 2v14a2 2 0 01-2 2H6a2 2 0 01-2-2V5a2 2 0 012-2z" />
      </>
    ),
    "arrow-left": <path d="M19 12H5m6-6l-6 6 6 6" />,
    "arrow-right": <path d="M5 12h14m-6-6l6 6-6 6" />,
    audit: (
      <>
        <path d="M4 4h16v16H4z" />
        <path d="M8 9h8M8 13h8M8 17h5" />
      </>
    ),
    bell: (
      <>
        <path d="M18 8a6 6 0 10-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" />
        <path d="M10 21h4" />
      </>
    ),
    book: (
      <>
        <path d="M4 5a3 3 0 013-3h5v18H7a3 3 0 00-3 2z" />
        <path d="M20 5a3 3 0 00-3-3h-5v18h5a3 3 0 013 2z" />
      </>
    ),
    check: <path d="M5 12l4 4L19 6" />,
    "chevron-down": <path d="M6 9l6 6 6-6" />,
    close: <path d="M6 6l12 12M18 6L6 18" />,
    dashboard: (
      <>
        <path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z" />
      </>
    ),
    download: (
      <>
        <path d="M12 3v12m-5-5l5 5 5-5" />
        <path d="M4 19h16" />
      </>
    ),
    file: (
      <>
        <path d="M6 2h8l4 4v16H6z" />
        <path d="M14 2v5h5M9 13h6M9 17h6" />
      </>
    ),
    filter: <path d="M4 5h16l-6 7v5l-4 2v-7z" />,
    help: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M9.8 9a2.3 2.3 0 114 1.5c-.9.8-1.8 1.2-1.8 2.5M12 17h.01" />
      </>
    ),
    menu: <path d="M4 7h16M4 12h16M4 17h16" />,
    plus: <path d="M12 5v14M5 12h14" />,
    project: (
      <>
        <path d="M3 7h7l2 2h9v11H3z" />
        <path d="M3 7V4h7l2 3" />
      </>
    ),
    quote: (
      <>
        <path d="M5 3h14v18H5z" />
        <path d="M8 8h8M8 12h5M8 16h8" />
      </>
    ),
    refresh: (
      <>
        <path d="M20 6v5h-5" />
        <path d="M18.5 16a8 8 0 10-1-10L20 11" />
      </>
    ),
    rules: (
      <>
        <path d="M4 6h8M16 6h4M4 12h3M11 12h9M4 18h10M18 18h2" />
        <circle cx="14" cy="6" r="2" />
        <circle cx="9" cy="12" r="2" />
        <circle cx="16" cy="18" r="2" />
      </>
    ),
    search: (
      <>
        <circle cx="10.5" cy="10.5" r="6.5" />
        <path d="M16 16l5 5" />
      </>
    ),
    settings: (
      <>
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.7 1.7 0 00.3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 00-1.9-.3 1.7 1.7 0 00-1 1.6v.2h-4V21a1.7 1.7 0 00-1-1.6 1.7 1.7 0 00-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 00.3-1.9A1.7 1.7 0 003 14H2.8v-4H3a1.7 1.7 0 001.6-1 1.7 1.7 0 00-.3-1.9L4.2 7 7 4.2l.1.1a1.7 1.7 0 001.9.3A1.7 1.7 0 0010 3V2.8h4V3a1.7 1.7 0 001 1.6 1.7 1.7 0 001.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 00-.3 1.9 1.7 1.7 0 001.6 1h.2v4H21a1.7 1.7 0 00-1.6 1z" />
      </>
    ),
    shield: (
      <>
        <path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11z" />
        <path d="M9 12l2 2 4-4" />
      </>
    ),
    template: (
      <>
        <path d="M4 3h16v18H4z" />
        <path d="M8 7h8M8 11h8M8 15h5" />
      </>
    ),
    users: (
      <>
        <circle cx="9" cy="8" r="3" />
        <path d="M3 20v-2a5 5 0 015-5h2a5 5 0 015 5v2M16 5a3 3 0 010 6M17 13a5 5 0 014 5v2" />
      </>
    ),
  };

  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="20"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.75"
      viewBox="0 0 24 24"
      width="20"
      {...props}
    >
      {paths[name]}
    </svg>
  );
}
