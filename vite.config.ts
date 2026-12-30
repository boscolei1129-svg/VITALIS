import {defineConfig,loadEnv} from 'vite';
import react from '@vitejs/plugin-react';

// Production CSP allows only the configured Supabase project, not every project.
export default defineConfig(({mode})=>{
 const env=loadEnv(mode,'.','VITE_');
 const url=env.VITE_SUPABASE_URL;
 const permitted=typeof url==='string'&&/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(url)&&/^sb_publishable_[A-Za-z0-9_-]+$/.test(env.VITE_SUPABASE_PUBLISHABLE_KEY??'');
 const connect=permitted?"connect-src 'self' "+url+" "+url.replace('https:','wss:'):"connect-src 'self'";
 return {base:'./',plugins:[
  {name:'dev-csp',apply:'serve',transformIndexHtml:html=>html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/,'')},
  {name:'production-csp',apply:'build',transformIndexHtml:html=>html.replace(/connect-src 'self'[^;]*;/,connect+';')},
  react()
 ]};
});
