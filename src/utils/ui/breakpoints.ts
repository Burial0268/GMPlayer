/**
 * The mobile shell (TabBar, mini player bar, bottom sheets) starts at this width and
 * below. Stylesheets write the same 768px as a literal (`@media (max-width: 768px)`,
 * global.scss): a media query cannot read a runtime constant, so keep the two in step.
 */
export const MOBILE_SHELL_MAX_WIDTH = 768;
export const MOBILE_SHELL_MEDIA_QUERY = `(max-width: ${MOBILE_SHELL_MAX_WIDTH}px)`;
