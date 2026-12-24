/** What the stand-in test network answers to this app's own questions; `state.landed` names the calls that went through. */

import { xdr } from '@stellar/stellar-sdk';

export const u32 = (value) => xdr.ScVal.scvU32(value);
export const text = (value) => xdr.ScVal.scvString(value);
export const list = (values) => xdr.ScVal.scvVec(values);
/** A record as a contract answers it: its names in order. */
export const record = (fields) =>
  xdr.ScVal.scvMap(
    Object.keys(fields)
      .sort()
      .map((name) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(name), val: fields[name] })),
  );
export const XLM = BigInt(10_000_000);
export const times = (state, name) => state.landed.filter((landed) => landed === name).length;
