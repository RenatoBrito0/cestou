// Supabase > Project Settings > API: "Project URL" e a chave "anon public".
// A chave anon é pública por desenho (vai no navegador). O que protege os dados
// é o RLS: o app só consegue ler preços e chamar as 3 funções de consulta.
// Este arquivo vai para o GitHub (público). NUNCA coloque aqui a chave service_role.
//
// Deixe supabaseUrl vazio para usar o servidor de demonstração local
// (npm run demo), que responde as mesmas RPCs com dados fictícios.
export const CONFIG = {
  supabaseUrl: 'https://ociuzhoahkdnegpdfajt.supabase.co',
  supabaseAnonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im9jaXV6aG9haGtkbmVncGRmYWp0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY4NjQ5OTQsImV4cCI6MjExMjQ0MDk5NH0.aVX8iGeqmhYYXZuoCoh12gj37DpRXzr6t8Xi_s_i_DE',
};
