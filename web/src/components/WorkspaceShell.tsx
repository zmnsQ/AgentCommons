import { type ReactNode } from "react";
import { useLocale } from "../i18n/locale";
import { ResponsiveSidebar } from "./ResponsiveSidebar";
import { useCompactViewport } from "../lib/useCompactViewport";

export function WorkspaceShell({
  navigation,
  topNavigation,
  children,
  route,
  navigationError,
  requestOpen = 0,
  title,
  mobileActions,
  navigationFooter,
  onBrandClick,
}: {
  navigation: ReactNode;
  topNavigation?: ReactNode;
  children: ReactNode;
  route: string | null;
  navigationError?: string | null;
  requestOpen?: number;
  title?: string | null;
  mobileActions?: ReactNode;
  navigationFooter?: ReactNode;
  onBrandClick?: () => void;
}) {
  const { locale } = useLocale();
  const zh = locale === "zh";
  const compact = useCompactViewport();
  const label = zh ? "工作区导航" : "Workspace navigation";

  return (
    <div className="workspace-frame">
      {navigationError && (
        <p className="banner banner--red workspace-navigation-error" role="alert">
          {navigationError}
        </p>
      )}
      <div className="app-shell workspace-shell workspace-shell--spatial">
        {compact ? (
          <ResponsiveSidebar
            activeSlug={route}
            title={title}
            requestOpen={requestOpen}
            mobileActions={mobileActions}
          >
            {navigation}
          </ResponsiveSidebar>
        ) : (
          <header className="spatial-top-dock workspace-navigation" aria-label={label}>
            <a
              className="spatial-dock-brand app-logo"
              href={"/" + (typeof location !== "undefined" ? location.search : "")}
              onClick={(event) => {
                if (!onBrandClick || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                event.preventDefault();
                onBrandClick();
              }}
            >
              <img src="/brand/mark.png" width="24" height="24" alt="" />
              <span>Agent Commons</span>
            </a>
            <span className="spatial-dock-divider" aria-hidden="true" />
            <div className="spatial-dock-center">{topNavigation ?? navigation}</div>
            {navigationFooter && <div className="spatial-dock-actions">{navigationFooter}</div>}
          </header>
        )}
        {children}
      </div>
    </div>
  );
}
