export interface TagGroup {
  label: string;
  values: string[];
}

export interface TagContext {
  groups: TagGroup[];
}

export function tagCount(context?: TagContext): number {
  return context?.groups.reduce((total, group) => total + group.values.length, 0) ?? 0;
}
