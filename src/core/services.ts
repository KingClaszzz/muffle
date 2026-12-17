import { direct, routed } from './net';

export async function bnbUsd(): Promise<number> {
  const res = await routed('price', 'https://data-api.binance.vision/api/v3/ticker/price?symbol=BNBUSDT');
  const j = (await res.json()) as { price: string };
  return Number(j.price);
}

/** The address a server sees when Muffle calls it: the Nym exit, not the user. */
export async function exitIp(): Promise<string> {
  const res = await routed('echo', 'https://api.ipify.org?format=json');
  return ((await res.json()) as { ip: string }).ip;
}

export async function exitCountry(): Promise<string> {
  const res = await routed('geo', 'https://api.country.is/');
  return ((await res.json()) as { country: string }).country;
}

/** The user's real address, fetched directly. Only after the user agreed, because it shows that address to the echo service. */
export async function directIp(consent: { userAgreed: true }): Promise<string> {
  const res = await direct('echo-direct', 'https://api4.ipify.org?format=json', consent);
  return ((await res.json()) as { ip: string }).ip;
}

export type ExitNode = { nodeId: number; hostname: string | null; exitIpr: boolean };
type Described = { node_id: number; description?: { host_information?: { ip_address?: string[]; hostname?: string | null }; declared_role?: { exit_ipr?: boolean } } };

/** Find the registered Nym node that owns an address, in nym-api's list of described nodes. */
export function matchExit(nodes: Described[], ip: string): ExitNode | null {
  const n = nodes.find((x) => x.description?.host_information?.ip_address?.includes(ip));
  return n ? { nodeId: n.node_id, hostname: n.description?.host_information?.hostname ?? null, exitIpr: !!n.description?.declared_role?.exit_ipr } : null;
}

/**
 * Nym's guide: "To confirm a Nym exit, compare the address with the exit gateway's IP address." Reads the same
 * nym-api the tunnel itself reads at setup (a declared clearnet flow), so it tells that host nothing new.
 */
export async function exitNode(ip: string): Promise<ExitNode | null> {
  const res = await direct('nym-topology', 'https://validator.nymtech.net/api/v1/nym-nodes/described', { userAgreed: true });
  return matchExit(((await res.json()) as { data: Described[] }).data, ip);
}

/** Replace an IPv4/IPv6 address with a documentation address before it is shown in a shared report. */
export function maskIp(ip: string): string {
  return ip.includes(':') ? '2001:db8::1' : '203.0.113.7';
}
