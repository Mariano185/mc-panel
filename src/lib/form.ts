/** Los campos de texto de un formulario. Si vino mal armado, ninguno: el que lo lee dice qué falta. */
export async function readForm(request: Request): Promise<Record<string, string | undefined>> {
  const form = await request.formData().catch(() => new FormData());
  return Object.fromEntries([...form].filter((field): field is [string, string] => typeof field[1] === "string"));
}
