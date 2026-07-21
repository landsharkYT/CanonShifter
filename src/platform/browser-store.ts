import { browser } from 'wxt/browser';
import type { KeyValueStore } from '../retention/service';

export function createBrowserStore(): KeyValueStore {
  return {
    async get<T>(key: string): Promise<T | undefined> {
      return (await browser.storage.local.get(key))[key] as T | undefined;
    },
    async set<T>(key: string, value: T): Promise<void> {
      await browser.storage.local.set({ [key]: value });
    },
    async remove(key: string): Promise<void> {
      await browser.storage.local.remove(key);
    }
  };
}

export function createBrowserSessionStore(): KeyValueStore {
  return {
    async get<T>(key: string): Promise<T | undefined> {
      return (await browser.storage.session.get(key))[key] as T | undefined;
    },
    async set<T>(key: string, value: T): Promise<void> {
      await browser.storage.session.set({ [key]: value });
    },
    async remove(key: string): Promise<void> {
      await browser.storage.session.remove(key);
    }
  };
}
