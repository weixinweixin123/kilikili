import { emptyLibrary, type MusicLibrary } from '../shared/library.mjs';
import { checkedLibrary } from '../shared/library-sync.mjs';

const storeName = 'data';
const libraryKey = 'library';

const database = () => new Promise<IDBDatabase>((resolve, reject) => {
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

export async function updateLibrary(change: (current: MusicLibrary) => MusicLibrary) {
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
        try {
          const current = request.result === undefined ? emptyLibrary() : checkedLibrary(request.result);
          updated = checkedLibrary(change(current));
          store.put(updated, libraryKey);
        } catch (error) {
          transaction.abort();
          reject(error);
        }
      };
    });
  } finally { db.close(); }
}
