// The current database account, not the claims of a previously issued token,
// owns identity and privileges. A request captures that authority at admission.
function createAccountAuthority({ db }) {
  const lookup = db.prepare("SELECT id, username, role FROM users WHERE id = ?");

  function resolveAccount(id) {
    if (typeof id !== "string" || !id) return null;
    const account = lookup.get(id);
    return account ? Object.freeze(account) : null;
  }

  return { resolveAccount, isAdministrator };
}

function isAdministrator(account) {
  return account?.role === "admin";
}

module.exports = { createAccountAuthority, isAdministrator };
