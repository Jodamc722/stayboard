// Read by app/layout.tsx, a server file, so it stays apart from lib/lang.ts and its hooks.
/** Runs in <head> before the first paint (app/layout.tsx): marks the page so English does not flash first. */
export const LANG_BOOT = "try{if(localStorage.getItem('lh:lang')==='es'){var d=document.documentElement;d.lang='es';d.setAttribute('data-es-wait','')}}catch(e){}"
export const LANG_BOOT_CSS = '@keyframes lh-es-show{to{opacity:1}}html[data-es-wait] body{opacity:0;animation:lh-es-show 0s 1.2s forwards}html[lang="es"] .lh-bar-label{font-size:9px}'
