import { createServer } from 'node:http';
import { describe, expect, it } from 'bun:test';
import {
  fetchWithPinnedDns,
  isAlwaysBlockedIp,
  isPrivateOrReservedIp,
  OutboundUrlError,
  validateOutboundUrl,
  validateOutboundUrlWithAddresses,
} from './url-safety';

describe('url-safety IP classification', () => {
  it('classifies loopback, unspecified, link-local/metadata, and multicast IPs as always blocked', () => {
    for (const ip of [
      '127.0.0.1',
      '127.255.255.254',
      '0.0.0.0',
      '169.254.169.254',
      '224.0.0.1',
      '255.255.255.255',
      '::1',
      '::',
      'fe80::1',
      'ff02::1',
      '::ffff:127.0.0.1',
      '::ffff:7f00:1',
      '::ffff:169.254.169.254',
      '64:ff9b::127.0.0.1',
    ]) {
      expect(isAlwaysBlockedIp(ip)).toBe(true);
      expect(isPrivateOrReservedIp(ip)).toBe(true);
    }
  });

  it('classifies RFC1918, CGNAT, and IPv6 ULA as private but not always-blocked', () => {
    for (const ip of [
      '10.0.0.5',
      '172.16.0.1',
      '172.31.255.254',
      '192.168.1.50',
      '100.64.0.1',
      'fc00::1',
      'fd12:3456:789a::1',
      '::ffff:192.168.1.10',
    ]) {
      expect(isAlwaysBlockedIp(ip)).toBe(false);
      expect(isPrivateOrReservedIp(ip)).toBe(true);
    }
  });

  it('allows public IPv4 and IPv6 addresses', () => {
    for (const ip of ['1.1.1.1', '8.8.8.8', '93.184.216.34', '2606:4700:4700::1111']) {
      expect(isAlwaysBlockedIp(ip)).toBe(false);
      expect(isPrivateOrReservedIp(ip)).toBe(false);
    }
  });
});

describe('validateOutboundUrl', () => {
  const publicDns = async () => ['93.184.216.34'];

  it('allows valid public http/https URLs resolving to public IPs', async () => {
    const parsed = await validateOutboundUrl('https://books.example.com/app/', {
      dnsLookupFn: publicDns,
    });
    expect(parsed.origin).toBe('https://books.example.com');
  });

  it('rejects non-http protocols and embedded credentials', async () => {
    await expect(
      validateOutboundUrl('file:///etc/passwd', { dnsLookupFn: publicDns })
    ).rejects.toThrow(OutboundUrlError);
    await expect(
      validateOutboundUrl('https://user:pass@books.example.com', { dnsLookupFn: publicDns })
    ).rejects.toThrow(OutboundUrlError);
  });

  it('always blocks localhost, loopback, and cloud metadata even when allowPrivate is true', async () => {
    const blockedUrls = [
      'http://localhost:3000',
      'http://localhost.:3000',
      'http://sub.localhost:3000',
      'http://127.0.0.1:3000',
      'http://0x7f000001:3000',
      'http://169.254.169.254/latest/meta-data/',
      'http://[::1]:3000',
      'http://[::ffff:127.0.0.1]:3000',
      'http://[fe80::1]:3000',
    ];
    for (const url of blockedUrls) {
      await expect(
        validateOutboundUrl(url, { allowPrivate: true, dnsLookupFn: publicDns })
      ).rejects.toThrow(OutboundUrlError);
    }
  });

  it('blocks private LAN IPs and local/single-label hostnames by default, and allows them when allowPrivate is true', async () => {
    const lanUrls = [
      'http://192.168.1.42:3000',
      'http://10.0.0.5:3000',
      'http://172.18.0.2:3000',
      'http://100.64.1.2:3000',
      'http://[fd00::1]:3000',
      'http://audiobooks.local:3000',
      'http://backup-server:3000',
    ];
    const lanDns = async () => ['192.168.1.42'];

    for (const url of lanUrls) {
      await expect(
        validateOutboundUrl(url, { allowPrivate: false, dnsLookupFn: lanDns })
      ).rejects.toThrow(OutboundUrlError);

      const allowed = await validateOutboundUrl(url, { allowPrivate: true, dnsLookupFn: lanDns });
      expect(allowed.protocol).toBe('http:');
    }
  });

  it('blocks hostnames whose DNS resolves to loopback, metadata, or private IPs', async () => {
    await expect(
      validateOutboundUrl('https://rebind.example.com', {
        allowPrivate: true,
        dnsLookupFn: async () => ['93.184.216.34', '127.0.0.1'],
      })
    ).rejects.toThrow(OutboundUrlError);

    await expect(
      validateOutboundUrl('https://metadata.example.com', {
        allowPrivate: true,
        dnsLookupFn: async () => ['169.254.169.254'],
      })
    ).rejects.toThrow(OutboundUrlError);

    await expect(
      validateOutboundUrl('https://lan-alias.example.com', {
        allowPrivate: false,
        dnsLookupFn: async () => ['10.0.0.8'],
      })
    ).rejects.toThrow(OutboundUrlError);

    const okWithLan = await validateOutboundUrl('https://lan-alias.example.com', {
      allowPrivate: true,
      dnsLookupFn: async () => ['10.0.0.8'],
    });
    expect(okWithLan.hostname).toBe('lan-alias.example.com');
  });

  it('blocks 6to4, Teredo, local-use NAT64 embedded private/metadata IPs, discard, and 192.88.99.0/24', async () => {
    const alwaysBlocked = [
      '2002:7f00:0001::', // 6to4 -> 127.0.0.1
      '2002:a9fe:a9fe::', // 6to4 -> 169.254.169.254
      '64:ff9b:1::127.0.0.1', // local-use NAT64 -> 127.0.0.1
      '64:ff9b:1::169.254.169.254', // local-use NAT64 -> 169.254.169.254
      '2001:0000:0000:0000:0000:0000:80ff:fffe', // Teredo -> inverted 127.0.0.1
      '100::1', // discard RFC 6666
      '192.88.99.1', // 6to4 relay anycast
    ];
    for (const ip of alwaysBlocked) {
      expect(isAlwaysBlockedIp(ip)).toBe(true);
      const url = ip.includes(':') ? `http://[${ip}]/` : `http://${ip}/`;
      await expect(
        validateOutboundUrl(url, { allowPrivate: true, skipDnsLookup: true })
      ).rejects.toThrow(OutboundUrlError);
      await expect(
        validateOutboundUrl(url, { allowPrivate: false, skipDnsLookup: true })
      ).rejects.toThrow(OutboundUrlError);
    }
  });

  it('pins DNS resolution in fetchWithPinnedDns and preserves Host header', async () => {
    const validated = await validateOutboundUrlWithAddresses('https://public.example.com/img', {
      dnsLookupFn: async () => ['93.184.216.34'],
    });
    expect(validated.resolvedAddresses).toEqual(['93.184.216.34']);

    let receivedHost = '';
    const server = createServer((req, res) => {
      receivedHost = req.headers.host ?? '';
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('pinned-ok');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    try {
      const addr = server.address() as { port: number };
      const res = await fetchWithPinnedDns(`http://rebind.example.test:${addr.port}/hello`, [
        '127.0.0.1',
      ]);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe('pinned-ok');
      expect(receivedHost).toBe(`rebind.example.test:${addr.port}`);
    } finally {
      server.close();
    }
  });
});
