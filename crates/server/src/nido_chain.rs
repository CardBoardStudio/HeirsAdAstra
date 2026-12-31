//! Read-only Stellar RPC authentication. Pins match Nido's testnet Perch
//! deployment (Nido `main` at `ea6615f0`, 2026-12-22); an unknown account
//! implementation fails closed. No transaction is signed or submitted. Only an
//! admin rule with exactly one passkey and nothing else asked of it can
//! authenticate with Nido's single-assertion message protocol.
use crate::*;
use stellar_xdr::*;

pub const NETWORK: &str = "Test SDF Network ; September 2015";
/// Account Wasm that Nido's testnet factories deploy and that keep their rules
/// as a `RuleSet`: `perch-account` 0.7.0 (factory `CCSQ6JH3…`, since
/// 2026-12-18) and the Perch 8672ecc account (factory `CCBKEFAW…`, 2026-12-07).
const ACCOUNT_WASMS: [&str; 2] = [
    "284d940a78f3affbd364c573b6ce8eb63ce074037c93326ff9ee398a1ed6efb6",
    "b7cbceb23296d8fb4ee06f1aa4fbf05ca2b92479019e498c2f610ecf2581215c",
];
/// Perch's WebAuthn verifier in `perch/verifiers`, which both factories pin.
const VERIFIER: &str = "CB5OHHMFCANLWLHXROFNUA2EBOBR6VCBIIT7YNQD6DM4TFVGBGEFFHTS";
/// Functions an any-contract admin rule leaves out (Perch rule-eval's
/// `any_contract_excluded_functions`). The account exposes none of them, so
/// such a rule still manages the account.
const ANY_CONTRACT_EXCLUDED: [&str; 6] = [
    "submit_guardian",
    "approve_change",
    "mint",
    "clawback",
    "set_admin",
    "set_authorized",
];
const MAX_RESPONSE: usize = 512 * 1024;

pub struct Config {
    pub enabled: bool,
    rpc: String,
    client: reqwest::Client,
    slots: tokio::sync::Semaphore,
    /// Which signed-in Nido accounts this host admits (docs/invite-only.md).
    pub access: crate::access::Policy,
}
impl Config {
    pub fn new(enabled: bool, rpc: String) -> Result<Self, Box<dyn std::error::Error>> {
        let url = url::Url::parse(&rpc)?;
        if url.scheme() != "https" && !(cfg!(test) && url.host_str() == Some("127.0.0.1")) {
            return Err("NIDO_RPC_URL must use HTTPS".into());
        }
        Ok(Self {
            enabled,
            rpc,
            client: reqwest::Client::builder()
                .timeout(std::time::Duration::from_secs(8))
                .redirect(reqwest::redirect::Policy::none())
                .build()?,
            slots: tokio::sync::Semaphore::new(8),
            access: Default::default(),
        })
    }
    pub fn with_access(mut self, access: crate::access::Policy) -> Self {
        self.access = access;
        self
    }
    pub async fn keys(&self, account: &str) -> ApiResult<Vec<String>> {
        if !self.enabled {
            return Err(unsupported());
        }
        let _slot = self.slots.try_acquire().map_err(|_| unavailable())?;
        tokio::time::timeout(std::time::Duration::from_secs(15), self.read_keys(account))
            .await
            .map_err(|_| unavailable())?
    }
    async fn rpc(&self, method: &str, params: serde_json::Value) -> ApiResult<serde_json::Value> {
        let mut response = self
            .client
            .post(&self.rpc)
            .json(&json!({"jsonrpc":"2.0","id":1,"method":method,"params":params}))
            .send()
            .await
            .map_err(|_| unavailable())?
            .error_for_status()
            .map_err(|_| unavailable())?;
        let mut body = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| unavailable())? {
            if body.len() + chunk.len() > MAX_RESPONSE {
                return Err(unavailable());
            }
            body.extend_from_slice(&chunk);
        }
        let response: serde_json::Value =
            serde_json::from_slice(&body).map_err(|_| unavailable())?;
        response
            .get("result")
            .filter(|_| response.get("error").is_none())
            .cloned()
            .ok_or_else(unavailable)
    }
    /// The account's deployed code, which must be a pinned Wasm, and its
    /// stored `RuleSet`, read together at one ledger.
    async fn state(&self, account: &str) -> ApiResult<(u64, ScVal)> {
        let contract = address(account)?;
        let rule_set = ScVal::Symbol(ScSymbol("RuleSet".try_into().unwrap()));
        let keys = [ScVal::LedgerKeyContractInstance, rule_set.clone()].map(|key| {
            LedgerKey::ContractData(LedgerKeyContractData {
                contract: contract.clone(),
                key,
                durability: ContractDataDurability::Persistent,
            })
            .to_xdr_base64(limits())
        });
        let keys: Vec<_> = keys
            .into_iter()
            .collect::<Result<_, _>>()
            .map_err(|_| unsupported())?;
        let result = self
            .rpc("getLedgerEntries", json!({ "keys": keys }))
            .await?;
        let entries = result["entries"].as_array().ok_or_else(unsupported)?;
        if entries.len() != 2 {
            return Err(unsupported());
        }
        let (mut code, mut rules) = (None, None);
        for entry in entries {
            let entry = LedgerEntryData::from_xdr_base64(
                entry["xdr"].as_str().ok_or_else(unsupported)?,
                limits(),
            )
            .map_err(|_| unsupported())?;
            let LedgerEntryData::ContractData(data) = entry else {
                return Err(unsupported());
            };
            if data.contract != contract || data.durability != ContractDataDurability::Persistent {
                return Err(unsupported());
            }
            match (data.key, data.val) {
                (ScVal::LedgerKeyContractInstance, ScVal::ContractInstance(instance)) => {
                    code = Some(instance.executable)
                }
                (key, val) if key == rule_set => rules = Some(val),
                _ => return Err(unsupported()),
            }
        }
        match code {
            Some(ContractExecutable::Wasm(Hash(hash)))
                if ACCOUNT_WASMS.contains(&hex::encode(hash).as_str()) => {}
            _ => return Err(unsupported()),
        }
        Ok((ledger(&result)?, rules.ok_or_else(unsupported)?))
    }
    async fn read_keys(&self, account: &str) -> ApiResult<Vec<String>> {
        let network = self.rpc("getNetwork", json!({})).await?;
        if network["passphrase"].as_str() != Some(NETWORK) {
            return Err(unavailable());
        }
        let (before, rules) = self.state(account).await?;
        let transaction = view_transaction(account)?;
        let result = self
            .rpc("simulateTransaction", json!({"transaction":transaction}))
            .await?;
        if result.get("error").is_some() || result.get("restorePreamble").is_some() {
            return Err(unsupported());
        }
        let at = ledger(&result)?;
        if at < before {
            return Err(unavailable());
        }
        let config = ScVal::from_xdr_base64(
            result["results"][0]["xdr"]
                .as_str()
                .ok_or_else(unsupported)?,
            limits(),
        )
        .map_err(|_| unsupported())?;
        let keys = admin_keys(account, &config, &rules, at)?;
        // Check the deployed code and rules on both sides of the configuration read.
        let (after, again) = self.state(account).await?;
        if after < at || again != rules {
            return Err(unavailable());
        }
        Ok(keys)
    }
}
pub fn unavailable() -> ApiError {
    ApiError(
        StatusCode::SERVICE_UNAVAILABLE,
        "Nido’s network could not be checked. Try signing in again shortly.".into(),
    )
}
fn unsupported() -> ApiError {
    ApiError(StatusCode::FORBIDDEN, "This wallet needs a current Nido testnet account whose admin rule has one passkey and nothing else. Post-quantum, multisig, frozen, and older accounts cannot sign in here yet.".into())
}
fn limits() -> Limits {
    Limits {
        depth: 64,
        len: MAX_RESPONSE,
    }
}
fn ledger(value: &serde_json::Value) -> ApiResult<u64> {
    value["latestLedger"]
        .as_u64()
        .filter(|x| *x > 0)
        .ok_or_else(unavailable)
}
fn address(value: &str) -> ApiResult<ScAddress> {
    let key = stellar_strkey::Contract::from_string(value).map_err(|_| unsupported())?;
    Ok(ScAddress::Contract(ContractId(Hash(key.0))))
}
fn view_transaction(account: &str) -> ApiResult<String> {
    let op = Operation {
        source_account: None,
        body: OperationBody::InvokeHostFunction(InvokeHostFunctionOp {
            host_function: HostFunction::InvokeContract(InvokeContractArgs {
                contract_address: address(account)?,
                function_name: ScSymbol("configuration".try_into().unwrap()),
                args: Default::default(),
            }),
            auth: Default::default(),
        }),
    };
    TransactionEnvelope::Tx(TransactionV1Envelope {
        tx: Transaction {
            source_account: MuxedAccount::Ed25519(Uint256([0; 32])),
            fee: 100,
            seq_num: SequenceNumber(1),
            cond: Preconditions::None,
            memo: Memo::None,
            operations: vec![op].try_into().unwrap(),
            ext: TransactionExt::V0,
        },
        signatures: Default::default(),
    })
    .to_xdr_base64(limits())
    .map_err(|_| unsupported())
}
fn field<'a>(value: &'a ScVal, name: &str) -> ApiResult<&'a ScVal> {
    let ScVal::Map(Some(map)) = value else {
        return Err(unsupported());
    };
    map.iter()
        .find(|e| matches!(&e.key, ScVal::Symbol(s) if s.0.as_slice() == name.as_bytes()))
        .map(|e| &e.val)
        .ok_or_else(unsupported)
}
fn vector(value: &ScVal) -> ApiResult<&[ScVal]> {
    match value {
        ScVal::Vec(Some(v)) => Ok(v.as_slice()),
        _ => Err(unsupported()),
    }
}
fn tag(value: &ScVal, expected: &str) -> bool {
    matches!(value, ScVal::Symbol(s) if s.0.as_slice() == expected.as_bytes())
}
/// Whether a stored rule's target and functions reach every function of the
/// account (Perch rule-eval's `manages_account`): `AnyExcept([])` on the
/// account itself (self-admin), or `AnyContract` on the all-zero contract
/// that leaves the account in and leaves out only functions the account does
/// not expose (any-contract).
fn reaches(contract: &ScVal, functions: &ScVal, account: &ScAddress) -> ApiResult<bool> {
    let ScVal::Address(target) = contract else {
        return Err(unsupported());
    };
    Ok(match vector(functions)? {
        [scope, except] if tag(scope, "AnyExcept") => {
            target == account && vector(except)?.is_empty()
        }
        [scope, contracts, except] if tag(scope, "AnyContract") => {
            *target == ScAddress::Contract(ContractId(Hash([0; 32])))
                && !vector(contracts)?.contains(&ScVal::Address(account.clone()))
                && vector(except)?
                    .iter()
                    .all(|f| ANY_CONTRACT_EXCLUDED.iter().any(|name| tag(f, name)))
        }
        _ => false,
    })
}
/// The passkeys that alone satisfy an admin rule of `rule_set`, the account's
/// `RuleSet(signers, records)`. A record is `(id, name, policies, rule)` and
/// its stored rule is `(contract, functions, conditions, signer positions,
/// threshold, caps, last ledger, grant generation, exact root)`.
fn admin_keys(
    account: &str,
    config: &ScVal,
    rule_set: &ScVal,
    ledger: u64,
) -> ApiResult<Vec<String>> {
    let gate = vector(field(config, "gate")?)?;
    if !gate.is_empty() {
        if gate.len() != 1 {
            return Err(unsupported());
        }
        match field(&gate[0], "until")? {
            ScVal::U32(until) if ledger >= u64::from(*until) => (),
            _ => return Err(unsupported()),
        }
    }
    let recovery = match field(config, "recovery_rule")? {
        ScVal::Void => None,
        ScVal::U32(id) => Some(*id),
        _ => return Err(unsupported()),
    };
    let account = address(account)?;
    let verifier = ScVal::Address(address(VERIFIER)?);
    let [table, records] = vector(rule_set)? else {
        return Err(unsupported());
    };
    let table = vector(table)?;
    let mut keys = Vec::new();
    for record in vector(records)? {
        let [ScVal::U32(id), _, policies, rule] = vector(record)? else {
            return Err(unsupported());
        };
        let [
            contract,
            functions,
            conditions,
            positions,
            threshold,
            caps,
            last_ledger,
            generation,
            root,
        ] = vector(rule)?
        else {
            return Err(unsupported());
        };
        // Reject expiring admin rules too: a cached session must not outlive one.
        if Some(*id) == recovery
            || !vector(policies)?.is_empty()
            || !reaches(contract, functions, &account)?
            || !vector(conditions)?.is_empty()
            || !vector(caps)?.is_empty()
            || [last_ledger, generation, root]
                .iter()
                .any(|v| **v != ScVal::Void)
            || *threshold != ScVal::U32(1)
        {
            continue;
        }
        let [ScVal::U32(position)] = vector(positions)? else {
            continue;
        };
        let signer = table
            .get(*position as usize)
            .ok_or_else(unsupported)
            .and_then(vector)?;
        if let [kind, signer_verifier, ScVal::Bytes(key)] = signer
            && tag(kind, "External")
            && *signer_verifier == verifier
            && key.len() >= 65
            && key[0] == 4
            && p256::ecdsa::VerifyingKey::from_sec1_bytes(&key.as_slice()[..65]).is_ok()
        {
            // Perch canonicalizes the first 65 bytes; a credential ID may follow.
            keys.push(hex::encode(&key.as_slice()[..65]));
        }
    }
    if keys.is_empty() {
        return Err(unsupported());
    }
    Ok(keys)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::sync::Mutex;
    pub fn account() -> String {
        stellar_strkey::Contract([1; 32]).to_string()
    }
    pub fn public_key() -> String {
        let key = p256::ecdsa::SigningKey::from_bytes((&[7u8; 32]).into()).unwrap();
        hex::encode(key.verifying_key().to_encoded_point(false).as_bytes())
    }
    fn vec(values: Vec<ScVal>) -> ScVal {
        ScVal::Vec(Some(ScVec(values.try_into().unwrap())))
    }
    fn symbol(value: &str) -> ScVal {
        ScVal::Symbol(ScSymbol(value.try_into().unwrap()))
    }
    fn contract(value: &str) -> ScVal {
        ScVal::Address(address(value).unwrap())
    }
    fn map(values: Vec<(&str, ScVal)>) -> ScVal {
        let mut entries: Vec<_> = values
            .into_iter()
            .map(|(k, val)| ScMapEntry {
                key: symbol(k),
                val,
            })
            .collect();
        entries.sort_by(|a, b| a.key.cmp(&b.key));
        ScVal::Map(Some(ScMap(entries.try_into().unwrap())))
    }
    fn set(value: &mut ScVal, name: &str, replacement: ScVal) {
        let ScVal::Map(Some(m)) = value else { panic!() };
        let mut entries = m.to_vec();
        entries
            .iter_mut()
            .find(|e| e.key == symbol(name))
            .unwrap()
            .val = replacement;
        *m = ScMap(entries.try_into().unwrap());
    }
    fn passkey() -> ScVal {
        vec(vec![
            symbol("External"),
            contract(VERIFIER),
            ScVal::Bytes(
                hex::decode(public_key() + &"ab".repeat(32))
                    .unwrap()
                    .try_into()
                    .unwrap(),
            ),
        ])
    }
    /// The constructor's any-contract admin rule, as `perch-account` 0.7.0 stores it.
    fn any_contract() -> Vec<ScVal> {
        vec![
            ScVal::Address(ScAddress::Contract(ContractId(Hash([0; 32])))),
            vec(vec![
                symbol("AnyContract"),
                vec(vec![]),
                vec(ANY_CONTRACT_EXCLUDED.iter().map(|f| symbol(f)).collect()),
            ]),
            vec(vec![]),
            vec(vec![ScVal::U32(0)]),
            ScVal::U32(1),
            vec(vec![]),
            ScVal::Void,
            ScVal::Void,
            ScVal::Void,
        ]
    }
    fn self_admin() -> Vec<ScVal> {
        let mut rule = any_contract();
        rule[0] = contract(&account());
        rule[1] = vec(vec![symbol("AnyExcept"), vec(vec![])]);
        rule
    }
    fn rule_set(signers: Vec<ScVal>, rule: Vec<ScVal>) -> ScVal {
        with_policies(signers, vec![], rule)
    }
    fn with_policies(signers: Vec<ScVal>, policies: Vec<ScVal>, rule: Vec<ScVal>) -> ScVal {
        let record = vec(vec![
            ScVal::U32(0),
            ScVal::String(ScString("admin".try_into().unwrap())),
            vec(policies),
            vec(rule),
        ]);
        vec(vec![vec(signers), vec(vec![record])])
    }
    fn admin() -> ScVal {
        rule_set(vec![passkey()], any_contract())
    }
    fn config() -> ScVal {
        map(vec![("gate", vec(vec![])), ("recovery_rule", ScVal::Void)])
    }
    fn result(config: ScVal) -> serde_json::Value {
        json!({"latestLedger":100,"results":[{"xdr":config.to_xdr_base64(limits()).unwrap()}]})
    }
    fn entries(wasm: &str, rule_set: Option<&ScVal>) -> serde_json::Value {
        let entry = |key, val| {
            LedgerEntryData::ContractData(ContractDataEntry {
                ext: ExtensionPoint::V0,
                contract: address(&account()).unwrap(),
                key,
                durability: ContractDataDurability::Persistent,
                val,
            })
            .to_xdr_base64(limits())
            .unwrap()
        };
        let mut entries = vec![json!({"xdr": entry(
            ScVal::LedgerKeyContractInstance,
            ScVal::ContractInstance(ScContractInstance {
                executable: ContractExecutable::Wasm(Hash(
                    hex::decode(wasm).unwrap().try_into().unwrap(),
                )),
                storage: None,
            }),
        )})];
        if let Some(rules) = rule_set {
            entries.push(json!({"xdr": entry(symbol("RuleSet"), rules.clone())}));
        }
        json!({"latestLedger":100,"entries":entries})
    }
    pub struct Mock {
        pub network: serde_json::Value,
        pub wasm: String,
        pub rule_set: Option<ScVal>,
        /// Replaces `rule_set` after the next ledger-entry read.
        pub next_rule_set: Option<ScVal>,
        pub configuration: serde_json::Value,
        pub calls: usize,
        pub offline: bool,
    }
    pub async fn mock() -> (Config, Arc<Mutex<Mock>>, tokio::task::JoinHandle<()>) {
        let state = Arc::new(Mutex::new(Mock {
            network: json!({"passphrase":NETWORK}),
            wasm: ACCOUNT_WASMS[0].into(),
            rule_set: Some(admin()),
            next_rule_set: None,
            configuration: result(config()),
            calls: 0,
            offline: false,
        }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let router = Router::new()
            .route(
                "/",
                post(
                    |State(state): State<Arc<Mutex<Mock>>>,
                     Json(request): Json<serde_json::Value>| async move {
                        let mut state = state.lock().unwrap();
                        state.calls += 1;
                        if state.offline {
                            return (StatusCode::SERVICE_UNAVAILABLE, Json(json!({})));
                        }
                        let result = match request["method"].as_str().unwrap() {
                            "getNetwork" => state.network.clone(),
                            "getLedgerEntries" => {
                                assert_eq!(request["params"]["keys"].as_array().unwrap().len(), 2);
                                let result = entries(&state.wasm, state.rule_set.as_ref());
                                if let Some(next) = state.next_rule_set.take() {
                                    state.rule_set = Some(next);
                                }
                                result
                            }
                            "simulateTransaction" => {
                                let tx = TransactionEnvelope::from_xdr_base64(
                                    request["params"]["transaction"].as_str().unwrap(),
                                    limits(),
                                )
                                .unwrap();
                                let TransactionEnvelope::Tx(tx) = tx else {
                                    panic!()
                                };
                                assert!(tx.signatures.is_empty());
                                let OperationBody::InvokeHostFunction(op) =
                                    &tx.tx.operations[0].body
                                else {
                                    panic!()
                                };
                                assert!(op.auth.is_empty());
                                let HostFunction::InvokeContract(call) = &op.host_function else {
                                    panic!()
                                };
                                assert_eq!(call.function_name.0.as_slice(), b"configuration");
                                state.configuration.clone()
                            }
                            _ => panic!("Only read-only RPC methods are allowed"),
                        };
                        (
                            StatusCode::OK,
                            Json(json!({"jsonrpc":"2.0","id":1,"result":result})),
                        )
                    },
                ),
            )
            .with_state(state.clone());
        let task = tokio::spawn(async move {
            axum::serve(listener, router).await.unwrap();
        });
        (Config::new(true, url).unwrap(), state, task)
    }
    #[test]
    fn accepts_only_independent_admin_passkeys() {
        let keys = |rules: &ScVal| admin_keys(&account(), &config(), rules, 100);
        assert_eq!(keys(&admin()).ok().unwrap(), vec![public_key()]);
        assert_eq!(
            keys(&rule_set(vec![passkey()], self_admin())).ok().unwrap(),
            vec![public_key()]
        );
        let other = contract(&stellar_strkey::Contract([2; 32]).to_string());
        let excluded = |contracts: Vec<ScVal>, functions: Vec<&str>| {
            vec(vec![
                symbol("AnyContract"),
                vec(contracts),
                vec(functions.into_iter().map(symbol).collect()),
            ])
        };
        let mut wrong_shapes = vec![];
        for (index, value) in [
            (0, other.clone()),
            (1, vec(vec![symbol("Only"), vec(vec![symbol("renew")])])),
            (1, excluded(vec![contract(&account())], vec![])),
            (1, excluded(vec![], vec!["transfer"])),
            (2, vec(vec![ScVal::Void])),
            (3, vec(vec![ScVal::U32(0), ScVal::U32(1)])),
            (3, vec(vec![ScVal::U32(1)])),
            (4, ScVal::U32(2)),
            (5, vec(vec![ScVal::Void])),
            (6, ScVal::U32(150)),
            (7, ScVal::U64(1)),
            (8, vec(vec![])),
        ] {
            let mut rule = any_contract();
            rule[index] = value;
            wrong_shapes.push(rule);
        }
        let mut self_on_other = self_admin();
        self_on_other[0] = other.clone();
        wrong_shapes.push(self_on_other);
        let mut limited_self = self_admin();
        limited_self[1] = vec(vec![symbol("AnyExcept"), vec(vec![symbol("upgrade")])]);
        wrong_shapes.push(limited_self);
        for (n, rule) in wrong_shapes.into_iter().enumerate() {
            assert!(keys(&rule_set(vec![passkey()], rule)).is_err(), "rule {n}");
        }
        let bad_key = vec(vec![
            symbol("External"),
            contract(VERIFIER),
            ScVal::Bytes(vec![4u8; 65].try_into().unwrap()),
        ]);
        for signer in [
            vec(vec![symbol("Delegated"), contract(VERIFIER)]),
            vec(vec![
                symbol("External"),
                // The retired 2026-10-22 verifier.
                contract("CDEV5YPS5IITPLQPYTKJGWBNZ2YZ7FQZIJNSHUMJRBE4QWYK2IVK4EJT"),
                ScVal::Bytes(hex::decode(public_key()).unwrap().try_into().unwrap()),
            ]),
            bad_key,
        ] {
            assert!(keys(&rule_set(vec![signer], any_contract())).is_err());
        }
        assert!(
            keys(&with_policies(
                vec![passkey()],
                vec![ScVal::Void],
                any_contract()
            ))
            .is_err()
        );
        let mut recovery = config();
        set(&mut recovery, "recovery_rule", ScVal::U32(0));
        assert!(admin_keys(&account(), &recovery, &admin(), 100).is_err());
        assert!(keys(&vec(vec![])).is_err());
        let mut frozen = config();
        set(
            &mut frozen,
            "gate",
            vec(vec![map(vec![("until", ScVal::U32(101))])]),
        );
        assert!(admin_keys(&account(), &frozen, &admin(), 100).is_err());
        assert!(admin_keys(&account(), &frozen, &admin(), 101).is_ok());
    }
    /// Rule sets read from real testnet accounts on 2026-12-31.
    #[test]
    fn decodes_testnet_rule_sets() {
        let keys = |account: &str, xdr: &str| {
            let LedgerEntryData::ContractData(data) =
                LedgerEntryData::from_xdr_base64(xdr.trim(), limits()).unwrap()
            else {
                panic!()
            };
            assert_eq!(data.contract, address(account).unwrap());
            admin_keys(account, &config(), &data.val, 100)
        };
        // A `perch-account` 0.7.0 account: the any-contract admin rule.
        assert_eq!(
            keys(
                "CB4ZNJBX3OQ6P3TJQ5Z5BX4GAX5FF75MKP6IV2DZ372H4N4BT7GZBUJB",
                include_str!("nido_chain/any-contract-admin.xdr")
            )
            .ok()
            .unwrap(),
            [
                "043755db5117602fdc05081fb5897c2f86d76b366d6470d63a7de8c941610c98de119d01284a74e3197bde749f7364265c043be3ec966e66233d87b53ba90cf1ab"
            ]
        );
        // The same, with two delegated session-key rules on other contracts.
        assert_eq!(
            keys(
                "CDNKCCU6E334PSUW5OJ7W3XDDH22PAVKHZWBVE55HDHEFTSOIN5OVAHD",
                include_str!("nido_chain/session-keys.xdr")
            )
            .ok()
            .unwrap(),
            [
                "046d4d096e66c25ce32fbf15888eca9ecf4d04e2aa3a7508d8afcf2938f9108b321c2b6e502ab6791c2c6c4539b091ffc0b370fe683046175a440bc595fc139dd5"
            ]
        );
        // A Perch 8672ecc account: the self-admin rule.
        assert_eq!(
            keys(
                "CDTHSNYUKPWDVPWSDAZ26GPVN55FBQKVXB6X2EIKC6JOYCAI36XF4ALP",
                include_str!("nido_chain/self-admin.xdr")
            )
            .ok()
            .unwrap(),
            [
                "04c2b6c964639aba71348613a737faecf1c9456520cb4201cfaa7a607383bbf5c4776c2a9d3c747d81f82bb106f4c8c1d86ef978da092c2ac978d24170c3baccfc"
            ]
        );
        // A post-quantum account's admin rule also asks for an ML-DSA
        // signature, which a passkey assertion cannot prove.
        assert!(
            keys(
                "CAGALOON5ZYTLME3JILV4YNXEESSG3MIEOTGECAGRIVUAV6UNAUXDGH7",
                include_str!("nido_chain/hybrid-admin.xdr")
            )
            .is_err()
        );
    }
    #[tokio::test]
    async fn rpc_checks_network_code_rules_and_monotonic_ledger() {
        let (config, state, task) = mock().await;
        for wasm in ACCOUNT_WASMS {
            state.lock().unwrap().wasm = wasm.into();
            assert_eq!(
                config.keys(&account()).await.ok().unwrap(),
                vec![public_key()]
            );
        }
        state.lock().unwrap().network =
            json!({"passphrase":"Public Global Stellar Network ; September 2015"});
        assert!(config.keys(&account()).await.is_err());
        state.lock().unwrap().network = json!({"passphrase":NETWORK});
        // The retired 2026-10-22 account, and unknown code.
        for wasm in [
            "2c976bfd98678f3b6fcf5514420a81ef5e5b9fc1c5b6c60ec6f2dd64448479d5".into(),
            "00".repeat(32),
        ] {
            state.lock().unwrap().wasm = wasm;
            assert!(config.keys(&account()).await.is_err());
        }
        state.lock().unwrap().wasm = ACCOUNT_WASMS[0].into();
        state.lock().unwrap().rule_set = None;
        assert!(config.keys(&account()).await.is_err());
        state.lock().unwrap().rule_set = Some(admin());
        state.lock().unwrap().next_rule_set = Some(rule_set(vec![passkey()], self_admin()));
        assert!(matches!(
            config.keys(&account()).await,
            Err(ApiError(StatusCode::SERVICE_UNAVAILABLE, _))
        ));
        state.lock().unwrap().rule_set = Some(admin());
        state.lock().unwrap().configuration["latestLedger"] = json!(99);
        assert!(config.keys(&account()).await.is_err());
        state.lock().unwrap().configuration["latestLedger"] = json!(100);
        state.lock().unwrap().configuration["restorePreamble"] = json!({});
        assert!(config.keys(&account()).await.is_err());
        state.lock().unwrap().offline = true;
        assert!(matches!(
            config.keys(&account()).await,
            Err(ApiError(StatusCode::SERVICE_UNAVAILABLE, _))
        ));
        task.abort();
    }
    #[tokio::test]
    #[ignore = "explicit live read-only network smoke; no wallet approval or chain writes"]
    async fn live_account_lookup() {
        let account =
            std::env::var("NIDO_SMOKE_ACCOUNT").expect("Set a public testnet wallet address");
        let config = Config::new(true, "https://soroban-testnet.stellar.org".into()).unwrap();
        match config.keys(&account).await {
            Ok(keys) => assert!(!keys.is_empty()),
            Err(e) => panic!("Live lookup failed: {}", e.1),
        }
    }
}
