// PROVISIONAL
// solo use esto para completar mi otra tarea :p

export interface Queryable {
    query<T = unknown>(text: string, params?: unknown[]): Promise<{ rows: T[]}>;
}

export async function withUser<T>(
    _userId: string,
    _fn: (tx: Queryable) => Promise<T>
): Promise<T> {
    // TODO: reemplazar esto por la implementacion real
    throw new Error("withUser no esta implementado");
}