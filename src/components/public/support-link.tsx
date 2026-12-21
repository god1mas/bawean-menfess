import type { ReactNode } from "react";

type SupportLinkProps = {
  children?: ReactNode;
  className?: string;
  showIcon?: boolean;
};

export function SupportLink({
  children = "Dukung Kami",
  className,
  showIcon = true,
}: SupportLinkProps) {
  return (
    <a
      href="/donatur/dukung"
      className={className}
    >
      {showIcon ? <span aria-hidden="true">💚 </span> : null}
      {children}
    </a>
  );
}
