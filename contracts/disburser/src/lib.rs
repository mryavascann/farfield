#![no_std]
//! Airplane Mode disburser contract. Placeholder: the implementation replaces this file.
use soroban_sdk::{contract, contractimpl, Env};

#[contract]
pub struct Disburser;

#[contractimpl]
impl Disburser {
    /// Placeholder so the crate and its dependencies compile.
    pub fn version(_env: Env) -> u32 {
        0
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};
    use soroban_sdk::Env;

    #[test]
    fn placeholder_compiles() {
        let env = Env::default();
        let id = env.register(Disburser, ());
        assert_eq!(DisburserClient::new(&env, &id).version(), 0);
        let key = SigningKey::from_bytes(&[7u8; 32]);
        assert_eq!(key.sign(b"x").to_bytes().len(), 64);
    }
}
