/** Una cuenta del panel, sin nada secreto. */
export interface Account {
  id: number;
  /** Como lo escribió al crearla. */
  name: string;
  isAdmin: boolean;
  /** Si al entrar se le pide el código del celular. */
  hasCode: boolean;
}

export interface AccountRow {
  id: number;
  name: string;
  is_admin: number;
  code_on: number;
}

/** Lo que hay que pedirle a la base para armar una cuenta. */
export const ACCOUNT_COLUMNS = "accounts.id, name, is_admin, code_on";

export const toAccount = ({ id, name, is_admin, code_on }: AccountRow): Account => ({ id, name, isAdmin: is_admin === 1, hasCode: code_on === 1 });
