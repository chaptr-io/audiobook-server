import { describe, expect, it } from 'bun:test';
import {
  isAlwaysBlockedIp,
  isPrivateOrReservedIp,
  OutboundUrlError,
  validateOutboundUrl,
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
});
