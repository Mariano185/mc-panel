/**
 * La dirección con la que se abre el panel desde afuera, si está atrás de un proxy con HTTPS: "https://panel.example.com".
 * null si se entra directo. Si está mal escrita, falla: con otra dirección los enlaces no andarían y no se podría entrar.
 */
export function publicOrigin(): string | null {
  const text = process.env.PANEL_URL?.trim();
  if (!text) return null;
  const url = URL.parse(text);
  if (url?.protocol !== "https:" || url.href !== `${url.origin}/`) {
    throw new Error(`PANEL_URL tiene que ser la dirección con la que se abre el panel, con https y sin nada después del nombre, como https://panel.example.com. Ahora es "${text}".`);
  }
  return url.origin;
}
