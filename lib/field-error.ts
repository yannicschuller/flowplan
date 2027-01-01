// Ties a field to what is wrong with it, said elsewhere (`id`). A file of its
// own: the app's shell needs it, not the setup wizards' parts with it.
export const invalid = (id: string, wrong: boolean) => (wrong ? { "aria-invalid": true, "aria-describedby": id } : {});
