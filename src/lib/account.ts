/** Una cuenta del panel, sin nada secreto. */
export interface Account {
  id: number;
  /** Como lo escribió al crearla. */
  name: string;
  isAdmin: boolean;
}

export interface AccountRow {
  id: number;
  name: string;
  is_admin: number;
}

/** Lo que hay que pedirle a la base para armar una cuenta. */
export const ACCOUNT_COLUMNS = "accounts.id, name, is_admin";

export const toAccount = ({ id, name, is_admin }: AccountRow): Account => ({ id, name, isAdmin: is_admin === 1 });
