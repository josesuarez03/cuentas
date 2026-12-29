const collator = new Intl.Collator('es', { sensitivity: 'base' });
/** Ni mayúsculas ni acentos (los ignora `collator`), ni espacios. */
const sameBank = (a: string, b: string) => collator.compare(a.replace(/\s/g, ''), b.replace(/\s/g, '')) === 0;

export interface BankGroup<T> { bank: string; accounts: T[]; grouped: boolean }

/** Junta los bancos con dos cuentas o más; las demás cuentas, y las que no tienen banco, van sueltas. */
export function groupByBank<T extends { bank: string; name: string }>(accounts: T[]): BankGroup<T>[] {
  const banks: { bank: string; accounts: T[] }[] = [];
  for (const account of accounts) {
    const bank = account.bank.trim();
    const found = bank && banks.find((b) => sameBank(b.bank, bank));
    if (found) found.accounts.push(account);
    else banks.push({ bank, accounts: [account] });
  }
  const title = (g: BankGroup<T>) => (g.grouped ? g.bank : g.accounts[0].name);
  return banks
    .map((b) => ({
      bank: b.bank,
      accounts: b.accounts.sort((x, y) => collator.compare(x.name, y.name)),
      grouped: b.accounts.length > 1,
    }))
    .sort((x, y) => collator.compare(title(x), title(y)));
}
