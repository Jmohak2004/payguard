// ENSIP-31 stores a concatenation of ERC-7930 envelopes. The payee address
// is a separate address record. Never accept a prefix of a malformed record.
export function parsePreferences(raw) {
  if (typeof raw !== 'string' || raw.length > 16386 || !/^0x(?:[\da-f]{2})*$/i.test(raw)) {
    throw new Error('Invalid payment-preference bytes.')
  }
  let cursor = 2
  function take(bytes) {
    const start = cursor
    cursor += bytes * 2
    if (cursor > raw.length) throw new Error('Truncated payment-preference record.')
    return raw.slice(start, cursor).toLowerCase()
  }

  const entries = []
  while (cursor < raw.length) {
    if (take(2) !== '0001') throw new Error('Unsupported payment-preference version.')
    const type = take(2)
    const chain = take(parseInt(take(1), 16))
    const address = take(parseInt(take(1), 16))
    if (!chain) throw new Error('Payment preference must identify a chain.')
    // We cannot validate an unknown namespace. Require review of the whole
    // record instead of using its understood prefix.
    if (type !== '0000') throw new Error('Payment preferences contain an unsupported chain type.')
    if ((chain.length > 2 && chain.startsWith('00')) || (address && address.length !== 40)) {
      throw new Error('Invalid EVM payment preference.')
    }
    const id = BigInt(`0x${chain}`)
    if (id === 0n) throw new Error('Invalid EVM payment preference.')
    if (id <= BigInt(Number.MAX_SAFE_INTEGER)) {
      entries.push({ chainId: Number(id), token: address ? `0x${address}` : 'native' })
    }
  }
  return entries
}
