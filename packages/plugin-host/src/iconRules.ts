/** Icon reference grammar, shared by manifest validation and icon resolution (same patterns as the spec schema). */

/** Letters/digits/`.`/`_`/`-` (SF Symbol names have dots); a name ending in .svg/.png is a mistyped path, not a symbol. */
export const BARE_ICON_NAME =
	/^(?!.*\.(svg|png)$)[A-Za-z][A-Za-z0-9._-]{0,63}$/;
/** `./a/b.svg`: no segment starts with a dot, so no `..` and no hidden files. */
export const ICON_PATH =
	/^\.\/([A-Za-z0-9_][A-Za-z0-9._ -]*\/)*[A-Za-z0-9_][A-Za-z0-9._ -]*\.(svg|png)$/;
