import { emptyLibrary, type MusicLibrary } from '../shared/library.mjs';
import { checkedLibrary } from '../shared/library-sync.mjs';

const storeName = 'data';
const libraryKey = 'library';

export const database = () => new Promise<IDBDatabase>((resolve, reject) => {
  const request = indexedDB.open('kilikili-mobile', 1);
  request.onupgradeneeded = () => request.result.createObjectStore(storeName);
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

export async function readLibrary() {
  const db = await database();
  try {
    return await new Promise<MusicLibrary>((resolve, reject) => {
      const request = db.transaction(storeName, 'readonly').objectStore(storeName).get(libraryKey);
      request.onsuccess = () => {
        try { resolve(request.result === undefined ? emptyLibrary() : checkedLibrary(request.result)); }
        catch (error) { reject(error); }
      };
      request.onerror = () => reject(request.error);
    });
  } finally { db.close(); }
}

export async function updateLibrary(change: (current: MusicLibrary, store: IDBObjectStore) => MusicLibrary) {
  return updateLibraryWithData<never>(undefined, (current, _value, store) => change(current, store));
}

export async function updateLibraryWithData<T>(key: string | undefined,
  change: (current: MusicLibrary, value: T | undefined, store: IDBObjectStore) => MusicLibrary) {
  const db = await database();
  try {
    return await new Promise<MusicLibrary>((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readwrite');
      const store = transaction.objectStore(storeName);
      const request = store.get(libraryKey);
      let updated: MusicLibrary;
      transaction.oncomplete = () => resolve(updated);
      transaction.onabort = () => reject(transaction.error);
      request.onsuccess = () => {
        function apply(value?: T) {
          try {
            const current = request.result === undefined ? emptyLibrary() : checkedLibrary(request.result);
            updated = checkedLibrary(change(current, value, store));
            if (JSON.stringify(current) !== JSON.stringify(updated)) store.put(updated, libraryKey);
          } catch (error) {
            transaction.abort();
            reject(error);
          }
        }
        if (key === undefined) return apply();
        const data = store.get(key);
        data.onsuccess = () => apply(data.result);
      };
    });
  } finally { db.close(); }
}

export async function readData<T>(key: string): Promise<T | undefined> {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction(storeName, 'readonly').objectStore(storeName).get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally { db.close(); }
}

export async function updateData<T>(key: string, change: (current: T | undefined) => T): Promise<T> {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readwrite');
      const store = transaction.objectStore(storeName);
      const request = store.get(key);
      let value: T;
      transaction.oncomplete = () => resolve(value);
      transaction.onabort = () => reject(transaction.error);
      request.onsuccess = () => {
        try {
          value = change(request.result);
          store.put(value, key);
        } catch (error) { transaction.abort(); reject(error); }
      };
    });
  } finally { db.close(); }
}
