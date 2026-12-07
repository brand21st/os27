// Kept out of the "use client" preferences module so server components can import the string.
const THEME_KEY = "eos.theme";

/** Inline script that applies the saved theme before paint (dashboard only). */
export const THEME_BOOT_SCRIPT = `(()=>{try{var t=localStorage.getItem("${THEME_KEY}")||"light";var d=t==="dark"||(t==="system"&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.classList.toggle("dark",d);document.documentElement.style.colorScheme=d?"dark":"light"}catch(e){}})()`;
