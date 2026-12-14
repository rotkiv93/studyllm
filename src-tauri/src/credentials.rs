use std::collections::HashMap;
use std::sync::Mutex;

const SERVICE: &str = "studyllm";

/// Keychain account holding every secret on macOS, as one JSON object of `ref_key` to secret.
const VAULT_ACCOUNT: &str = "vault";

/// macOS asks permission per keychain item, again after every new build of an app that has no stable
/// signing identity, so there all secrets share one item. Elsewhere each keeps its own: Windows caps a
/// credential at 2560 bytes, far less than several OAuth tokens together.
const USE_VAULT: bool = cfg!(target_os = "macos");

/// One secret per account name; the OS keychain, or a map in tests.
trait SecretStore {
    fn get(&self, account: &str) -> Result<Option<String>, String>;
    fn set(&self, account: &str, secret: &str) -> Result<(), String>;
    fn delete(&self, account: &str) -> Result<(), String>;
}

struct Keychain;

impl SecretStore for Keychain {
    fn get(&self, account: &str) -> Result<Option<String>, String> {
        let entry = keyring::Entry::new(SERVICE, account).map_err(|e| e.to_string())?;
        match entry.get_password() {
            Ok(secret) => Ok(Some(secret)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    }

    fn set(&self, account: &str, secret: &str) -> Result<(), String> {
        let entry = keyring::Entry::new(SERVICE, account).map_err(|e| e.to_string())?;
        entry.set_password(secret).map_err(|e| e.to_string())
    }

    fn delete(&self, account: &str) -> Result<(), String> {
        let entry = keyring::Entry::new(SERVICE, account).map_err(|e| e.to_string())?;
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(e.to_string()),
        }
    }
}

/// All secrets in one item, read once per run. A secret saved by an earlier version under its own
/// item is copied in the first time it is asked for; the old item is left in place until the secret
/// is removed, so going back to that version still works.
struct Vault<S> {
    store: S,
    cache: Option<HashMap<String, String>>,
}

impl<S: SecretStore> Vault<S> {
    const fn new(store: S) -> Self {
        Vault { store, cache: None }
    }

    /// A read that fails (the student said no) or can't be parsed is an error, never an empty vault:
    /// the next write would otherwise erase every saved secret.
    fn entries(&mut self) -> Result<HashMap<String, String>, String> {
        if let Some(entries) = &self.cache {
            return Ok(entries.clone());
        }
        let entries: HashMap<String, String> = match self.store.get(VAULT_ACCOUNT)? {
            Some(json) => serde_json::from_str(&json)
                .map_err(|e| format!("The saved keys could not be read: {e}"))?,
            None => HashMap::new(),
        };
        self.cache = Some(entries.clone());
        Ok(entries)
    }

    fn save(&mut self, entries: HashMap<String, String>) -> Result<(), String> {
        let json = serde_json::to_string(&entries).map_err(|e| e.to_string())?;
        self.store.set(VAULT_ACCOUNT, &json)?;
        self.cache = Some(entries);
        Ok(())
    }

    fn put(&mut self, ref_key: &str, secret: &str) -> Result<(), String> {
        let mut entries = self.entries()?;
        if entries.get(ref_key).map(String::as_str) == Some(secret) {
            return Ok(());
        }
        entries.insert(ref_key.to_string(), secret.to_string());
        self.save(entries)
    }

    fn take(&mut self, ref_key: &str) -> Result<Option<String>, String> {
        if let Some(secret) = self.entries()?.get(ref_key) {
            return Ok(Some(secret.clone()));
        }
        let old = self.store.get(ref_key)?;
        if let Some(secret) = &old {
            self.put(ref_key, secret)?;
        }
        Ok(old)
    }

    fn forget(&mut self, ref_key: &str) -> Result<(), String> {
        let mut entries = self.entries()?;
        // The old item goes first, or `take` would bring the secret back from it.
        self.store.delete(ref_key)?;
        if entries.remove(ref_key).is_some() {
            self.save(entries)?;
        }
        Ok(())
    }
}

static VAULT: Mutex<Vault<Keychain>> = Mutex::new(Vault::new(Keychain));

fn vault() -> std::sync::MutexGuard<'static, Vault<Keychain>> {
    VAULT
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Non-command keyring helpers, shared by the `credentials_*` Tauri commands below and by the
/// OAuth flow (`oauth::commands`), which needs the same one-opaque-string-per-ref storage for
/// access/refresh tokens without going through IPC.
pub fn store(ref_key: &str, secret: &str) -> Result<(), String> {
    if USE_VAULT {
        vault().put(ref_key, secret)
    } else {
        Keychain.set(ref_key, secret)
    }
}

pub fn load(ref_key: &str) -> Result<Option<String>, String> {
    if USE_VAULT {
        vault().take(ref_key)
    } else {
        Keychain.get(ref_key)
    }
}

pub fn remove(ref_key: &str) -> Result<(), String> {
    if USE_VAULT {
        vault().forget(ref_key)
    } else {
        Keychain.delete(ref_key)
    }
}

#[tauri::command]
pub fn credentials_set(ref_key: String, secret: String) -> Result<(), String> {
    store(&ref_key, &secret)
}

#[tauri::command]
pub fn credentials_get(ref_key: String) -> Result<Option<String>, String> {
    load(&ref_key)
}

#[tauri::command]
pub fn credentials_delete(ref_key: String) -> Result<(), String> {
    remove(&ref_key)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::{Cell, RefCell};

    #[derive(Default)]
    struct Memory {
        items: RefCell<HashMap<String, String>>,
        reads: Cell<usize>,
        refuse: Cell<bool>,
    }

    impl SecretStore for Memory {
        fn get(&self, account: &str) -> Result<Option<String>, String> {
            if self.refuse.get() {
                return Err("denied".into());
            }
            self.reads.set(self.reads.get() + 1);
            Ok(self.items.borrow().get(account).cloned())
        }

        fn set(&self, account: &str, secret: &str) -> Result<(), String> {
            self.items
                .borrow_mut()
                .insert(account.into(), secret.into());
            Ok(())
        }

        fn delete(&self, account: &str) -> Result<(), String> {
            self.items.borrow_mut().remove(account);
            Ok(())
        }
    }

    #[test]
    fn reads_the_vault_item_once_however_many_secrets_are_asked_for() {
        let memory = Memory::default();
        memory.set(VAULT_ACCOUNT, r#"{"a":"1","b":"2"}"#).unwrap();
        let mut vault = Vault::new(memory);
        assert_eq!(vault.take("a").unwrap().as_deref(), Some("1"));
        assert_eq!(vault.take("b").unwrap().as_deref(), Some("2"));
        assert_eq!(vault.store.reads.get(), 1);
    }

    #[test]
    fn copies_an_old_item_in_and_keeps_it_until_removed() {
        let memory = Memory::default();
        memory.set("provider:1", "sk-old").unwrap();
        let mut vault = Vault::new(memory);
        assert_eq!(vault.take("provider:1").unwrap().as_deref(), Some("sk-old"));
        assert!(vault.store.items.borrow()[VAULT_ACCOUNT].contains("sk-old"));
        assert!(vault.store.items.borrow().contains_key("provider:1"));

        vault.forget("provider:1").unwrap();
        assert_eq!(vault.take("provider:1").unwrap(), None);
    }

    #[test]
    fn a_refused_read_never_overwrites_the_saved_secrets() {
        let memory = Memory::default();
        memory.set(VAULT_ACCOUNT, r#"{"a":"1"}"#).unwrap();
        memory.refuse.set(true);
        let mut vault = Vault::new(memory);
        assert!(vault.put("b", "2").is_err());
        assert_eq!(vault.store.items.borrow()[VAULT_ACCOUNT], r#"{"a":"1"}"#);
    }
}
