/** Reserved / placeholder domains that can never receive real mail (RFC 2606, RFC 6761). Browser-safe. */
const DUMMY_DOMAIN = /(^|\.)(example\.(com|org|net)|test|invalid|localhost|example)$/i;

export function isDummyAddress(email: string): boolean {
  const d = email.split("@")[1]?.toLowerCase() ?? "";
  return !d || DUMMY_DOMAIN.test(d);
}
