export function normalizeAuthIdentifier(rawInput: string): {
  authEmail: string;
  displayLabel: string;
  isSynthetic: boolean;
} {
  const cleaned = rawInput.trim().toLowerCase();
  if (cleaned.includes('@')) {
    return {
      authEmail: cleaned,
      displayLabel: cleaned,
      isSynthetic: false,
    };
  }
  // Strip spaces, dashes, or +91 prefix for phone numbers or usernames
  const digitsOnly = cleaned.replace(/\D/g, '');
  if (digitsOnly.length === 10) {
    return {
      authEmail: `${digitsOnly}@users.collectiq.app`,
      displayLabel: digitsOnly,
      isSynthetic: true,
    };
  }
  if (digitsOnly.length === 12 && digitsOnly.startsWith('91')) {
    const local10 = digitsOnly.slice(2);
    return {
      authEmail: `${local10}@users.collectiq.app`,
      displayLabel: local10,
      isSynthetic: true,
    };
  }
  const slug = cleaned.replace(/[^a-z0-9._-]/g, '');
  return {
    authEmail: `${slug || 'user'}@users.collectiq.app`,
    displayLabel: slug || cleaned,
    isSynthetic: true,
  };
}
