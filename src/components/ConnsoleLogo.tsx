import React from 'react';

/** Logo con i colori del tema attivo (`logo-front` e `logo-back` in index.css). */
export const ConnsoleLogo: React.FC<{ className?: string; label?: string }> = ({
  className,
  label,
}) => (
  <svg
    viewBox="327 33 690 690"
    className={className}
    role={label ? 'img' : undefined}
    aria-label={label}
    aria-hidden={label ? undefined : true}
  >
    <path className="fill-logo-back" d="M473 402H542V657L473 582Z" />
    <path fill="#000" fillOpacity="0.16" d="M473 402H542V430H473Z" />
    <path className="fill-logo-front" d="M802 95L870 171V431L802 357Z" />
    <path fill="#000" fillOpacity="0.1" d="M802 318L870 389V431L802 357Z" />
    <path className="fill-logo-back" d="M473 75H537Q547 77 560 91L938 505V144H885L828 75H1007V680L542 171V249L473 176Z" />
    <path
      className="fill-logo-front"
      fillRule="evenodd"
      d="M337 75L802 581V504L870 579V680H808Q800 680 795 674L545 402H405V612H456L521 680H337ZM380 255L396 241L454 299L396 357L380 342L423 299ZM455 336H522V355H455Z"
    />
  </svg>
);
