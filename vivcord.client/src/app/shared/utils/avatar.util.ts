export function getInitials(name?: string | null, fallback = '??'): string {
  return (name ? name.substring(0, 2) : fallback).toUpperCase();
}
