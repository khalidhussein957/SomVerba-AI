/** Opaque application identifiers, independent of the persistence provider. */
export type Id<Table extends string = string> = string & { readonly __table?: Table };
