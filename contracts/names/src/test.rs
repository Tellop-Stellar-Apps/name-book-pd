//! The book against the network's own test money contract, with real `G...`
//! wallets that keep 1 test XLM for themselves, never a stand-in for either.
extern crate std;

use std::{rc::Rc, string::ToString, vec, vec::Vec as List};

use super::*;
use soroban_sdk::{
    contractclient,
    testutils::{
        storage::Persistent as _, Address as _, AuthorizedFunction, AuthorizedInvocation,
        Deployer as _, EnvTestConfig, Events as _, Ledger as _, MockAuth, MockAuthInvoke,
    },
    xdr::{self, WriteXdr as _},
    Event as _, InvokeError, Symbol, TryFromVal,
};

const XLM: i128 = 10_000_000;
const DEPOSIT: i128 = 5 * XLM;
/// What the network keeps in every wallet.
const KEPT: i128 = XLM;
const DAYS: u32 = 30;
const TIME: u64 = DAYS as u64 * DAY_IN_SECONDS;
const TO_RENEW: u64 = 3 * DAY_IN_SECONDS;
/// The test network's own numbers on 2026-12-24.
const NOW: u64 = 1_798_100_000;
const LEDGER: u32 = 6_415_122;

/// The money's own refusal: too little in the wallet, or no room in it.
const MONEY_BALANCE: u32 = 10;

struct Book {
    e: Env,
    book: NameBookClient<'static>,
    money: TokenClient<'static>,
}

/// A test environment with the test network's clock, lives and reserve, that writes no snapshot files.
fn new_env() -> Env {
    let e = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    e.ledger().with_mut(|ledger| {
        ledger.timestamp = NOW;
        ledger.sequence_number = LEDGER;
        ledger.max_entry_ttl = 180 * DAY;
        ledger.min_persistent_entry_ttl = 7 * DAY;
        ledger.min_temp_entry_ttl = DAY;
        ledger.base_reserve = (KEPT / 2) as u32;
    });
    e
}

/// A published book in the network's own test money, then every signature mocked. The contract
/// is registered first: a constructor that asked for a signature fails here, as at publish.
fn book_with(deposit: i128, days_kept: u32) -> Book {
    let e = new_env();
    let create = xdr::HostFunction::CreateContract(xdr::CreateContractArgs {
        contract_id_preimage: xdr::ContractIdPreimage::Asset(xdr::Asset::Native),
        executable: xdr::ContractExecutable::StellarAsset,
    });
    let money = e.host().invoke_function(create).unwrap();
    let money = Address::try_from_val(&e, &Val::try_from_val(&e, &money).unwrap()).unwrap();
    let values = NameBookArgs::__constructor(&money, &deposit, &days_kept);
    let book = NameBookClient::new(&e, &e.register(NameBook, values));
    e.mock_all_auths();
    Book {
        money: TokenClient::new(&e, &money),
        e,
        book,
    }
}

fn book() -> Book {
    book_with(DEPOSIT, DAYS)
}

fn account_id(number: u8) -> xdr::AccountId {
    xdr::AccountId(xdr::PublicKey::PublicKeyTypeEd25519(xdr::Uint256(
        [number; 32],
    )))
}

impl Book {
    /// The address of the wallet with this number, opened or not.
    fn address(&self, number: u8) -> Address {
        let address = xdr::ScVal::Address(xdr::ScAddress::Account(account_id(number)));
        Address::try_from_val(&self.e, &address).unwrap()
    }
    /// Writes a wallet of the network that holds `balance` and has room for `room` more. A real wallet has
    /// less room than the network's largest number while its open offers would buy that much test XLM.
    fn write_wallet(&self, number: u8, balance: i128, room: Option<i128>) -> Address {
        let ext = match room {
            None => xdr::AccountEntryExt::V0,
            Some(room) => xdr::AccountEntryExt::V1(xdr::AccountEntryExtensionV1 {
                liabilities: xdr::Liabilities {
                    buying: i64::MAX - (balance + room) as i64,
                    selling: 0,
                },
                ext: xdr::AccountEntryExtensionV1Ext::V0,
            }),
        };
        let entry = xdr::LedgerEntry {
            last_modified_ledger_seq: 0,
            data: xdr::LedgerEntryData::Account(xdr::AccountEntry {
                account_id: account_id(number),
                balance: balance as i64,
                seq_num: xdr::SequenceNumber(0),
                num_sub_entries: 0,
                inflation_dest: None,
                flags: 0,
                home_domain: Default::default(),
                thresholds: xdr::Thresholds([1, 0, 0, 0]),
                signers: Default::default(),
                ext,
            }),
            ext: xdr::LedgerEntryExt::V0,
        };
        let at = xdr::LedgerKey::Account(xdr::LedgerKeyAccount {
            account_id: account_id(number),
        });
        self.e
            .host()
            .add_ledger_entry(&Rc::new(at), &Rc::new(entry), None)
            .unwrap();
        self.address(number)
    }
    /// A wallet with 100 test XLM.
    fn wallet(&self, number: u8) -> Address {
        self.write_wallet(number, 100 * XLM, None)
    }
    /// Leaves room for `room` more in a wallet, or all the room there is.
    fn set_room(&self, number: u8, room: Option<i128>) {
        self.write_wallet(number, self.money.balance(&self.address(number)), room);
    }
    fn text(&self, name: &str) -> String {
        String::from_str(&self.e, name)
    }
    fn claim(&self, wallet: &Address, name: &str) -> Result<(), Refused> {
        refused(self.book.try_claim(wallet, &self.text(name)))
    }
    fn renew(&self, wallet: &Address) -> Result<(), Refused> {
        refused(self.book.try_renew(wallet))
    }
    fn give_back(&self, wallet: &Address) -> Result<(), Refused> {
        refused(self.book.try_give_back(wallet))
    }
    fn hand_over(&self, wallet: &Address, to: &Address) -> Result<(), Refused> {
        refused(self.book.try_hand_over(wallet, to))
    }
    fn collect(&self, wallet: &Address) -> Result<(), Refused> {
        refused(self.book.try_collect(wallet))
    }
    fn look_up(&self, name: &str) -> Option<Address> {
        self.book.look_up(&self.text(name))
    }
    fn name_of(&self, wallet: &Address) -> Option<std::string::String> {
        self.book.name_of(wallet).map(|name| name.to_string())
    }
    fn waiting(&self, wallet: &Address) -> i128 {
        self.book.waiting(wallet)
    }
    fn held(&self) -> i128 {
        self.money.balance(&self.book.address)
    }
    /// The time moves to this many seconds after the start, a ledger every five seconds.
    fn at(&self, seconds: u64) {
        self.e.ledger().with_mut(|ledger| {
            ledger.timestamp = NOW + seconds;
            ledger.sequence_number = LEDGER + (seconds / 5) as u32;
        });
    }
    /// A record as it is stored.
    fn stored<T: TryFromVal<Env, Val>>(&self, key: &DataKey) -> Option<T> {
        self.e.as_contract(&self.book.address, || {
            self.e.storage().persistent().get(key)
        })
    }
    /// Everything a refused call must leave as it was.
    fn all_of(&self, wallets: &[&Address]) -> (Overview, i128, List<(Option<Entry>, i128, i128)>) {
        let of_wallet = |wallet: &&Address| {
            let balance = self.money.balance(wallet);
            (self.book.holding(wallet), self.waiting(wallet), balance)
        };
        let all = wallets.iter().map(of_wallet).collect();
        (self.book.overview(), self.held(), all)
    }
}

/// Why a call was refused.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum Refused {
    /// By the book, with its own number.
    Book(Error),
    /// By the money's contract, with that contract's number.
    Money(u32),
    /// By the network: somebody did not sign.
    NotSigned,
}

fn refused<T: core::fmt::Debug, C: core::fmt::Debug>(
    answer: Result<Result<T, C>, Result<Error, InvokeError>>,
) -> Result<(), Refused> {
    match answer {
        Ok(_) => Ok(()),
        Err(Ok(error)) => Err(Refused::Book(error)),
        Err(Err(InvokeError::Contract(number))) => Err(Refused::Money(number)),
        Err(Err(InvokeError::Abort)) => Err(Refused::NotSigned),
    }
}

const NOT_FREE: Result<(), Refused> = Err(Refused::Book(Error::NameNotFree));
const ALREADY: Result<(), Refused> = Err(Refused::Book(Error::AlreadyHasName));
const NO_NAME: Result<(), Refused> = Err(Refused::Book(Error::HasNoName));
const TOO_LATE: Result<(), Refused> = Err(Refused::Book(Error::TooLateToRenew));
const ENDED: Result<(), Refused> = Err(Refused::Book(Error::NameEnded));
const OTHER_HAS: Result<(), Refused> = Err(Refused::Book(Error::OtherHasName));
const NOTHING: Result<(), Refused> = Err(Refused::Book(Error::NothingWaiting));
const TO_THE_BOOK: Result<(), Refused> = Err(Refused::Book(Error::HandedToBook));
const NO_MONEY: Result<(), Refused> = Err(Refused::Money(MONEY_BALANCE));

// ---- The ordinary path ----

#[test]
fn a_wallet_takes_a_name_and_both_directions_answer() {
    let b = book();
    let ada = b.wallet(1);
    assert_eq!(b.look_up("ada"), None);
    assert_eq!(b.name_of(&ada), None);
    assert_eq!(b.book.entry(&b.text("ada")), None);

    assert_eq!(b.claim(&ada, "ada"), Ok(()));

    assert_eq!(b.look_up("ada"), Some(ada.clone()));
    assert_eq!(b.name_of(&ada).as_deref(), Some("ada"));
    assert_eq!(b.money.balance(&ada), 95 * XLM);
    assert_eq!(b.held(), DEPOSIT);
    let entry = Entry {
        name: b.text("ada"),
        holder: ada.clone(),
        place: 1,
        ends_at: NOW + TIME,
        free_at: NOW + TIME + TO_RENEW,
        running: true,
        free: false,
    };
    assert_eq!(b.book.entry(&b.text("ada")), Some(entry.clone()));
    assert_eq!(b.book.holding(&ada), Some(entry));
    assert_eq!(b.waiting(&ada), 0);
    assert_eq!(
        b.book.overview(),
        Overview {
            money_contract: b.money.address.clone(),
            deposit: DEPOSIT,
            days_kept: DAYS,
            names: 1,
            waiting: 0,
            now: NOW,
        }
    );
}

#[test]
fn a_name_given_back_is_free_at_once_and_its_deposit_returns_once() {
    let b = book();
    let (ada, bob) = (b.wallet(1), b.wallet(2));
    b.claim(&ada, "ada").unwrap();
    assert_eq!(b.claim(&bob, "ada"), NOT_FREE);
    assert_eq!(b.give_back(&ada), Ok(()));
    assert_eq!(b.money.balance(&ada), 100 * XLM);
    assert_eq!(b.held(), 0);
    assert_eq!(b.look_up("ada"), None);
    assert_eq!(b.name_of(&ada), None);
    assert_eq!(b.give_back(&ada), NO_NAME);

    assert_eq!(b.claim(&bob, "ada"), Ok(()));
    assert_eq!(b.give_back(&ada), NO_NAME);
    assert_eq!(b.look_up("ada"), Some(bob));
    assert_eq!(b.held(), DEPOSIT);
}

#[test]
fn a_name_handed_over_takes_its_deposit_and_its_end_with_it() {
    let b = book();
    let (ada, bob) = (b.wallet(1), b.wallet(2));
    b.claim(&ada, "ada").unwrap();
    b.at(1_000);
    assert_eq!(b.hand_over(&ada, &bob), Ok(()));
    assert_eq!(b.look_up("ada"), Some(bob.clone()));
    assert_eq!(b.name_of(&ada), None);
    let entry = b.book.holding(&bob).unwrap();
    assert_eq!((entry.ends_at, entry.place), (NOW + TIME, 1));
    // The first holder may take another name, and the new one gets the deposit.
    assert_eq!(b.give_back(&ada), NO_NAME);
    assert_eq!(b.claim(&ada, "lovelace"), Ok(()));
    assert_eq!(b.give_back(&bob), Ok(()));
    assert_eq!(b.money.balance(&bob), 105 * XLM);
    assert_eq!(b.money.balance(&ada), 90 * XLM);
}

#[test]
fn a_wallet_has_one_name_and_a_name_one_holder() {
    let b = book();
    let (ada, bob) = (b.wallet(1), b.wallet(2));
    b.claim(&ada, "ada").unwrap();
    b.claim(&bob, "bob").unwrap();
    let before = b.all_of(&[&ada, &bob]);
    assert_eq!(b.claim(&ada, "ada"), ALREADY);
    assert_eq!(b.claim(&ada, "lovelace"), ALREADY);
    assert_eq!(b.claim(&ada, "bob"), ALREADY);
    assert_eq!(b.hand_over(&ada, &bob), OTHER_HAS);
    assert_eq!(b.hand_over(&ada, &ada), OTHER_HAS);
    assert_eq!(b.all_of(&[&ada, &bob]), before);
    let carol = b.wallet(3);
    for refusal in [
        b.renew(&carol),
        b.give_back(&carol),
        b.hand_over(&carol, &ada),
    ] {
        assert_eq!(refusal, NO_NAME);
    }
}

// ---- The clock ----

/// The name's four edges, and what each call says there: no second in which two of them disagree.
#[test]
fn every_call_sees_a_name_end_and_become_free_in_the_same_second() {
    let free = TIME + TO_RENEW;
    for (second, running, is_free) in [
        (TIME - 1, true, false),
        (TIME, false, false),
        (free - 1, false, false),
        (free, false, true),
    ] {
        // Each call is tried on its own book: it changes what the next would see.
        let there = || {
            let b = book();
            let (ada, bob) = (b.wallet(1), b.wallet(2));
            b.claim(&ada, "ada").unwrap();
            b.at(second);
            (b, ada, bob)
        };
        let (b, ada, bob) = there();
        assert_eq!(b.look_up("ada").is_some(), running);
        assert_eq!(b.name_of(&ada).is_some(), running);
        let entry = b.book.entry(&b.text("ada")).unwrap();
        assert_eq!((entry.running, entry.free), (running, is_free));
        assert_eq!(b.book.holding(&ada), Some(entry.clone()));
        assert_eq!(
            b.book.latest(&0, &20).entries,
            Vec::from_array(&b.e, [entry])
        );

        assert_eq!(
            b.claim(&bob, "ada"),
            if is_free { Ok(()) } else { NOT_FREE }
        );
        assert_eq!(b.look_up("ada") == Some(bob.clone()), is_free);

        let (b, ada, _) = there();
        assert_eq!(b.renew(&ada), if is_free { TOO_LATE } else { Ok(()) });
        assert_eq!(b.look_up("ada").is_some(), !is_free);

        let (b, ada, _) = there();
        assert_eq!(
            b.claim(&ada, "lovelace"),
            if is_free { Ok(()) } else { ALREADY }
        );

        let (b, ada, bob) = there();
        assert_eq!(
            b.hand_over(&ada, &bob),
            if running { Ok(()) } else { ENDED }
        );

        // The holder's deposit is there at every second.
        let (b, ada, _) = there();
        assert_eq!(b.give_back(&ada), Ok(()));
        assert_eq!(b.money.balance(&ada), 100 * XLM);
    }
}

#[test]
fn a_renewal_counts_from_now_and_costs_no_deposit() {
    let b = book();
    let ada = b.wallet(1);
    b.claim(&ada, "ada").unwrap();
    for second in [0, 1, TIME, TIME + TIME + TO_RENEW - 1] {
        b.at(second);
        assert_eq!(b.renew(&ada), Ok(()));
        let entry = b.book.holding(&ada).unwrap();
        assert_eq!((entry.ends_at, entry.place), (NOW + second + TIME, 1));
    }
    assert_eq!(b.held(), DEPOSIT);
    assert_eq!(b.money.balance(&ada), 95 * XLM);
}

// ---- A name whose time ended ----

#[test]
fn whoever_takes_an_ended_name_sends_the_old_holder_their_deposit() {
    let b = book();
    let (ada, bob) = (b.wallet(1), b.wallet(2));
    b.claim(&ada, "ada").unwrap();
    b.at(TIME + TO_RENEW);
    b.claim(&bob, "ada").unwrap();
    assert_eq!(b.look_up("ada"), Some(bob.clone()));
    assert_eq!(b.money.balance(&ada), 100 * XLM);
    assert_eq!(b.money.balance(&bob), 95 * XLM);
    assert_eq!(b.held(), DEPOSIT);

    // The old holder has nothing left here: no name, and no second deposit out of the new holder's.
    assert_eq!(b.name_of(&ada), None);
    assert_eq!(b.book.holding(&ada), None);
    for refusal in [b.give_back(&ada), b.renew(&ada), b.hand_over(&ada, &bob)] {
        assert_eq!(refusal, NO_NAME);
    }
    assert_eq!(b.collect(&ada), NOTHING);
    assert_eq!(b.claim(&ada, "lovelace"), Ok(()));
    assert_eq!(b.name_of(&bob).as_deref(), Some("ada"));
    assert_eq!(b.name_of(&ada).as_deref(), Some("lovelace"));
}

#[test]
fn a_wallet_whose_own_name_is_free_takes_another_with_the_same_deposit() {
    for next in ["lovelace", "ada"] {
        let b = book();
        // Exactly one deposit and what the network keeps in the wallet.
        let ada = b.write_wallet(1, DEPOSIT + KEPT, None);
        b.claim(&ada, "ada").unwrap();
        b.at(TIME + TO_RENEW);
        assert_eq!(b.claim(&ada, next), Ok(()));
        assert_eq!(b.money.balance(&ada), KEPT);
        assert_eq!(b.held(), DEPOSIT);
        assert_eq!(b.look_up(next), Some(ada.clone()));
        assert_eq!(b.name_of(&ada).as_deref(), Some(next));
        assert_eq!(b.book.overview().names, 1);
        if next != "ada" {
            assert_eq!(b.book.entry(&b.text("ada")), None);
        }
    }
}

#[test]
fn a_wallet_can_leave_its_old_name_and_take_one_that_another_left() {
    let b = book();
    let (ada, bob) = (b.wallet(1), b.wallet(2));
    b.claim(&ada, "ada").unwrap();
    b.claim(&bob, "bob").unwrap();
    b.at(TIME + TO_RENEW);
    assert_eq!(b.claim(&ada, "bob"), Ok(()));
    assert_eq!(b.look_up("bob"), Some(ada.clone()));
    assert_eq!(b.book.entry(&b.text("ada")), None);
    assert_eq!(b.book.holding(&bob), None);
    assert_eq!(b.money.balance(&ada), 95 * XLM);
    assert_eq!(b.money.balance(&bob), 100 * XLM);
    assert_eq!(b.held(), DEPOSIT);
    assert_eq!(b.book.overview().names, 1);
}

#[test]
fn a_name_handed_to_a_wallet_with_an_old_one_waits_until_that_is_free() {
    let b = book();
    let (ada, bob) = (b.wallet(1), b.wallet(2));
    b.claim(&bob, "bob").unwrap();
    b.at(TIME - 10);
    b.claim(&ada, "ada").unwrap();
    // Bob may still renew: nobody else may take that from him.
    for second in [TIME - 1, TIME, TIME + TO_RENEW - 1] {
        b.at(second);
        assert_eq!(b.hand_over(&ada, &bob), OTHER_HAS);
    }
    b.at(TIME + TO_RENEW);
    assert_eq!(b.hand_over(&ada, &bob), Ok(()));
    assert_eq!(b.look_up("ada"), Some(bob.clone()));
    assert_eq!(b.name_of(&bob).as_deref(), Some("ada"));
    assert_eq!(b.book.entry(&b.text("bob")), None);
    assert_eq!(b.name_of(&ada), None);
    // Bob's own deposit came back, and Ada's stays with the name.
    assert_eq!(b.money.balance(&bob), 100 * XLM);
    assert_eq!(b.money.balance(&ada), 95 * XLM);
    assert_eq!(b.held(), DEPOSIT);
    assert_eq!(b.book.overview().names, 1);
}

/// The book pays itself back to itself: a deposit that went to it would never leave.
#[test]
fn a_name_is_never_handed_to_the_book_itself() {
    let b = book();
    let (ada, bob) = (b.wallet(1), b.wallet(2));
    b.claim(&ada, "ada").unwrap();
    assert_eq!(b.hand_over(&ada, &b.book.address), TO_THE_BOOK);
    assert_eq!(b.look_up("ada"), Some(ada.clone()));
    b.at(TIME + TO_RENEW);
    b.claim(&bob, "ada").unwrap();
    assert_eq!(b.money.balance(&ada), 100 * XLM);
    assert_eq!(b.held(), DEPOSIT);
}

// ---- A deposit that cannot be sent back ----

/// A real wallet refuses test XLM when its open offers would buy so much of it that no room
/// is left. Its holder can do that on purpose, so a name must not depend on it.
#[test]
fn a_name_is_free_also_when_its_old_holder_cannot_be_paid() {
    for (room, waits) in [(DEPOSIT, false), (DEPOSIT - 1, true), (0, true)] {
        let b = book();
        let (ada, bob, carol) = (b.wallet(1), b.wallet(2), b.wallet(3));
        b.claim(&ada, "ada").unwrap();
        b.set_room(1, Some(room));
        b.at(TIME + TO_RENEW);
        assert_eq!(b.claim(&bob, "ada"), Ok(()));
        assert_eq!(b.look_up("ada"), Some(bob.clone()));
        assert_eq!(b.name_of(&ada), None);
        if !waits {
            assert_eq!(b.waiting(&ada), 0);
            assert_eq!(b.money.balance(&ada), 100 * XLM);
            continue;
        }
        assert_eq!(b.waiting(&ada), DEPOSIT);
        assert_eq!(b.book.overview().waiting, DEPOSIT);
        assert_eq!(b.held(), 2 * DEPOSIT);

        // It waits as long as the wallet has no room, and is nobody else's.
        let before = b.all_of(&[&ada, &bob]);
        assert_eq!(b.collect(&ada), NO_MONEY);
        assert_eq!(b.collect(&bob), NOTHING);
        assert_eq!(b.all_of(&[&ada, &bob]), before);
        b.at(400 * DAY_IN_SECONDS);
        assert_eq!(b.waiting(&ada), DEPOSIT);

        // Room again: anyone's call sends it, once, and only to the wallet it is for.
        b.set_room(1, Some(DEPOSIT));
        b.e.set_auths(&[]);
        assert_eq!(b.collect(&ada), Ok(()));
        assert_eq!(b.e.auths(), vec![]);
        assert_eq!(b.collect(&ada), NOTHING);
        assert_eq!(b.money.balance(&ada), 100 * XLM);
        assert_eq!(b.money.balance(&carol), 100 * XLM);
        assert_eq!(b.held(), DEPOSIT);
        assert_eq!(b.book.overview().waiting, 0);
    }
}

#[test]
fn deposits_that_wait_for_one_wallet_add_up() {
    let b = book();
    let (ada, bob, carol) = (b.wallet(1), b.wallet(2), b.wallet(3));
    b.claim(&ada, "ada").unwrap();
    b.set_room(1, Some(0));
    // Her own next claim finds the old name free; the deposit cannot come back, so she leaves a new one.
    b.at(TIME + TO_RENEW);
    b.claim(&ada, "lovelace").unwrap();
    assert_eq!(b.waiting(&ada), DEPOSIT);
    assert_eq!(b.money.balance(&ada), 90 * XLM);
    b.set_room(1, Some(DEPOSIT - 1));
    b.at(2 * (TIME + TO_RENEW));
    b.claim(&bob, "lovelace").unwrap();
    assert_eq!(b.waiting(&ada), 2 * DEPOSIT);
    assert_eq!(b.held(), 3 * DEPOSIT);
    // The same when a name is handed to her: her old one is cleared, and this deposit waits too.
    b.set_room(1, Some(2 * DEPOSIT));
    b.claim(&ada, "ada").unwrap();
    b.set_room(1, Some(0));
    b.at(3 * (TIME + TO_RENEW));
    b.claim(&carol, "carol").unwrap();
    b.hand_over(&carol, &ada).unwrap();
    assert_eq!(b.waiting(&ada), 3 * DEPOSIT);
    assert_eq!(b.name_of(&ada).as_deref(), Some("carol"));
    b.set_room(1, None);
    b.collect(&ada).unwrap();
    assert_eq!(b.money.balance(&ada), 100 * XLM);
}

#[test]
fn a_wallet_without_room_keeps_its_name_when_it_tries_to_give_it_back() {
    let b = book();
    let ada = b.wallet(1);
    b.claim(&ada, "ada").unwrap();
    b.set_room(1, Some(DEPOSIT - 1));
    let before = b.all_of(&[&ada]);
    assert_eq!(b.give_back(&ada), NO_MONEY);
    assert_eq!(b.all_of(&[&ada]), before);
    assert_eq!(b.look_up("ada"), Some(ada));
}

/// A closed wallet is no reason for a deposit to wait: the network opens the wallet again with
/// it. Only a deposit below what a new wallet must hold cannot do that.
#[test]
fn a_closed_wallet_is_opened_again_by_its_deposit() {
    for (reserve, waits) in [(KEPT, false), (KEPT + 2, true)] {
        let b = book_with(LOWEST_DEPOSIT, DAYS);
        let (ada, bob) = (b.wallet(1), b.wallet(2));
        let closed = b.address(9);
        b.claim(&ada, "ada").unwrap();
        b.hand_over(&ada, &closed).unwrap();
        assert!(b.money.try_balance(&closed).is_err());
        b.e.ledger()
            .with_mut(|ledger| ledger.base_reserve = (reserve / 2) as u32);
        b.at(TIME + TO_RENEW);
        assert_eq!(b.claim(&bob, "ada"), Ok(()));
        assert_eq!(b.waiting(&closed), if waits { LOWEST_DEPOSIT } else { 0 });
        if !waits {
            assert_eq!(b.money.balance(&closed), LOWEST_DEPOSIT);
        }
        assert_eq!(b.look_up("ada"), Some(bob));
    }
}

// ---- Who signs ----

/// What a wallet signs for a call, and for the money's `transfer` inside it.
fn signed(b: &Book, call: &str, args: Vec<Val>, pays: Option<&Address>) -> AuthorizedInvocation {
    let e = &b.e;
    let inside = pays.map(|wallet| AuthorizedInvocation {
        function: AuthorizedFunction::Contract((
            b.money.address.clone(),
            Symbol::new(e, "transfer"),
            (wallet, &b.book.address, DEPOSIT).into_val(e),
        )),
        sub_invocations: vec![],
    });
    AuthorizedInvocation {
        function: AuthorizedFunction::Contract((
            b.book.address.clone(),
            Symbol::new(e, call),
            args,
        )),
        sub_invocations: inside.into_iter().collect(),
    }
}

#[test]
fn only_the_wallet_that_acts_is_asked_and_it_pays_one_deposit_at_most() {
    let b = book();
    let e = &b.e;
    let (ada, bob, carol) = (b.wallet(1), b.wallet(2), b.wallet(3));
    let name = b.text("ada");
    let claim = |wallet: &Address| signed(&b, "claim", (wallet, &name).into_val(e), Some(wallet));

    b.book.claim(&ada, &name);
    assert_eq!(e.auths(), vec![(ada.clone(), claim(&ada))]);
    b.book.renew(&ada);
    let renew = signed(&b, "renew", (&ada,).into_val(e), None);
    assert_eq!(e.auths(), vec![(ada.clone(), renew)]);

    // The same signature takes a name that somebody else left, and one whose taker has an old name too.
    b.at(TIME + TO_RENEW);
    b.book.claim(&bob, &name);
    assert_eq!(e.auths(), vec![(bob.clone(), claim(&bob))]);
    b.claim(&ada, "lovelace").unwrap();
    b.at(2 * (TIME + TO_RENEW));
    b.book.claim(&ada, &name);
    assert_eq!(e.auths(), vec![(ada.clone(), claim(&ada))]);

    b.book.hand_over(&ada, &carol);
    let hand_over = signed(&b, "hand_over", (&ada, &carol).into_val(e), None);
    assert_eq!(e.auths(), vec![(ada, hand_over)]);
    b.book.give_back(&carol);
    let give_back = signed(&b, "give_back", (&carol,).into_val(e), None);
    assert_eq!(e.auths(), vec![(carol, give_back)]);
}

#[test]
fn nobody_acts_for_another_wallet() {
    let b = book();
    let e = &b.e;
    // Only a contract's address can sign alone in a test like this one.
    let (ada, mallory) = (b.wallet(1), Address::generate(e));
    let name = b.text("ada");
    /// `mallory` signs `call`, and the `transfer` a claim holds, with these very arguments.
    fn as_mallory(b: &Book, mallory: &Address, call: &str, args: Vec<Val>, ada: &Address) {
        b.e.mock_auths(&[MockAuth {
            address: mallory,
            invoke: &MockAuthInvoke {
                contract: &b.book.address,
                fn_name: call,
                args,
                sub_invokes: &[MockAuthInvoke {
                    contract: &b.money.address,
                    fn_name: "transfer",
                    args: (ada, &b.book.address, DEPOSIT).into_val(&b.e),
                    sub_invokes: &[],
                }],
            },
        }]);
    }
    let not_signed = Err(Refused::NotSigned);
    e.set_auths(&[]);
    assert_eq!(b.claim(&ada, "ada"), not_signed);
    as_mallory(&b, &mallory, "claim", (&ada, &name).into_val(e), &ada);
    assert_eq!(b.claim(&ada, "ada"), not_signed);
    assert_eq!(b.look_up("ada"), None);

    e.mock_all_auths();
    b.claim(&ada, "ada").unwrap();
    let before = b.all_of(&[&ada, &mallory]);
    for signs in [false, true] {
        let sign = |call: &str, args: Vec<Val>| {
            if signs {
                as_mallory(&b, &mallory, call, args, &ada);
            } else {
                e.set_auths(&[]);
            }
        };
        sign("renew", (&ada,).into_val(e));
        assert_eq!(b.renew(&ada), not_signed);
        sign("give_back", (&ada,).into_val(e));
        assert_eq!(b.give_back(&ada), not_signed);
        sign("hand_over", (&ada, &mallory).into_val(e));
        assert_eq!(b.hand_over(&ada, &mallory), not_signed);
    }
    assert_eq!(b.all_of(&[&ada, &mallory]), before);
}

/// The two steps a wallet takes on the network: a trial run writes down what the sender of the
/// call has to agree to, and some ledgers later the call runs with exactly that and nothing else.
#[test]
fn what_the_wallet_agreed_to_still_holds_some_ledgers_later() {
    let there = || {
        let b = book();
        let (ada, bob) = (b.wallet(1), b.wallet(2));
        b.claim(&ada, "ada").unwrap();
        b.at(TIME + TO_RENEW);
        b.e.host().set_source_account(account_id(2)).unwrap();
        (b, bob)
    };
    let (trial, bob) = there();
    trial.claim(&bob, "ada").unwrap();
    let asked = trial.e.host().get_recorded_auth_payloads().unwrap();
    assert_eq!(asked.len(), 1);
    // No address: the network's way to say "the one who sends the call".
    assert_eq!(asked[0].address, None);

    let (real, bob) = there();
    real.at(TIME + TO_RENEW + 100);
    real.e.set_auths(&[xdr::SorobanAuthorizationEntry {
        credentials: xdr::SorobanCredentials::SourceAccount,
        root_invocation: asked[0].invocation.clone(),
    }]);
    assert_eq!(real.claim(&bob, "ada"), Ok(()));
    assert_eq!(real.look_up("ada"), Some(bob));
}

// ---- Between a trial run and the real one, while the person reads their wallet's window ----

type Call = fn(&Book) -> Result<(), Refused>;

/// Which records a call writes, how long each is then, and how much the network counts for the whole call.
/// A record that only lives longer is not among them: the network does not count that as writing it.
fn written(b: &Book, sender: u8, call: Call) -> (List<(xdr::LedgerKey, usize)>, [u32; 4]) {
    let stored = || {
        let records = b.e.host().get_stored_entries().unwrap().into_iter();
        let now = records.map(|(key, record)| (key, record.map(|(entry, _life)| entry)));
        now.collect::<List<_>>()
    };
    let before = stored();
    // Whoever sends a call signs it with that, and no record of a signature is written.
    b.e.host().set_source_account(account_id(sender)).unwrap();
    call(b).unwrap();
    let used = b.e.cost_estimate().resources();
    let length = |entry: Rc<xdr::LedgerEntry>| entry.to_xdr(xdr::Limits::none()).unwrap().len();
    let changed = stored().into_iter().filter(|now| !before.contains(now));
    (
        changed
            .map(|(key, now)| ((*key).clone(), now.map_or(0, length)))
            .collect(),
        [
            used.disk_read_entries,
            used.memory_read_entries,
            used.write_entries,
            used.write_bytes,
        ],
    )
}

/// The network lets a change touch only the records that its trial run named, and write no more bytes than it did.
/// So a change that lands after others must need exactly what its trial run needed when it was still the first.
#[test]
fn whoever_comes_second_needs_no_more_than_the_trial_run_named() {
    // Each call, its sender, and how many records it writes. A claim writes the contract with its counts, the page of the
    // latest, the name, its wallet, and the money's two records.
    let calls: [(&str, u8, Call, u32); 8] = [
        (
            "take a new name",
            9,
            |b| b.claim(&b.address(9), "mia-of-the-north"),
            6,
        ),
        // Two more: the old holder's own record, and the wallet that gets the old deposit.
        ("take a free name", 9, |b| b.claim(&b.address(9), "cem"), 8),
        // The old name's record is one more, and all the rest is this wallet's own.
        (
            "leave an old name for a new one",
            3,
            |b| b.claim(&b.address(3), "kai"),
            7,
        ),
        // The name and its wallet. The page is not written: the name keeps its place.
        ("renew", 1, |b| b.renew(&b.address(1)), 2),
        ("give back", 1, |b| b.give_back(&b.address(1)), 6),
        // The name and both wallets.
        (
            "hand over",
            1,
            |b| b.hand_over(&b.address(1), &b.address(9)),
            3,
        ),
        // Also the contract, the page, the old name and the money's two records.
        (
            "hand over to a wallet with an old name",
            1,
            |b| b.hand_over(&b.address(1), &b.address(3)),
            8,
        ),
        ("collect", 5, |b| b.collect(&b.address(4)), 4),
    ];
    for (what, sender, call, records) in calls {
        // Ada and Bob hold names, Cem's name is free again, and a deposit waits for wallet 4.
        let make = || {
            let b = book();
            for (number, name) in [(1, "ada"), (2, "bob"), (3, "cem"), (4, "dora")] {
                b.claim(&b.wallet(number), name).unwrap();
            }
            for number in 5..=9 {
                b.wallet(number);
            }
            b.at(TIME);
            b.renew(&b.address(1)).unwrap();
            b.renew(&b.address(2)).unwrap();
            b.at(TIME + TO_RENEW);
            b.set_room(4, Some(0));
            b.claim(&b.address(5), "dora").unwrap();
            b.set_room(4, None);
            b.at(TIME + TO_RENEW + 100);
            b
        };
        let tried = make();
        let named = written(&tried, sender, call);
        assert_eq!(named.1[2], records, "{what}");

        // Meanwhile others take short and long names, renew, hand over and give back.
        let b = make();
        b.claim(&b.address(6), "a-name-of-20-letters").unwrap();
        b.claim(&b.address(7), "zoe").unwrap();
        b.renew(&b.address(2)).unwrap();
        b.hand_over(&b.address(6), &b.address(8)).unwrap();
        b.give_back(&b.address(7)).unwrap();
        b.claim(&b.address(7), "zoe-the-second").unwrap();
        b.give_back(&b.address(2)).unwrap();
        assert_eq!(written(&b, sender, call), named, "{what}");
    }
}

/// Up to 39 names of others fit on the page beside this one. With one more, the claim needs a page that its
/// trial run did not name: the network turns it down whole, and the trial run of a second press names the right one.
#[test]
fn a_claim_needs_another_page_only_when_its_page_got_full_meanwhile() {
    let after = |others: u32| {
        let b = book();
        b.wallet(9);
        let zoe = b.wallet(8);
        for _ in 0..others {
            b.claim(&zoe, "zoe").unwrap();
            b.give_back(&zoe).unwrap();
        }
        written(&b, 9, |b| b.claim(&b.address(9), "ida"))
    };
    let named = after(0);
    assert_eq!(after(1), named);
    assert_eq!(after(39), named);
    assert_ne!(after(40).0, named.0);
}

// ---- Each limit ----

#[test]
fn a_name_has_only_small_letters_digits_and_single_dashes() {
    let good = [
        "ada",
        "a12",
        "a-b",
        "x-1-y-2",
        "ada-lovelace",
        "abcdefghij-123456789",
    ];
    for (number, name) in (1..).zip(good) {
        let b = book();
        let wallet = b.wallet(number);
        assert_eq!(b.claim(&wallet, name), Ok(()), "{name}");
        assert_eq!(b.look_up(name), Some(wallet));
    }
    let b = book();
    let ada = b.wallet(1);
    let long = "a".repeat(300);
    for name in [
        "",
        "a",
        "ab",
        "abcdefghijklmnopqrstu",
        &long, // too short, too long
        "Ada",
        "ADA",
        "adA",
        " ada",
        "ada ",
        "a da",
        "a_b",
        "a.b",
        "a\0b",
        "ada\n", // other characters
        "1ada",
        "-ada",
        "ada-",
        "a--b",
        "---", // a digit or a dash in the wrong place
        "çiçek",
        "ışık",
        "kadın",
        "аda",
        "ada\u{200b}",
        "a\u{2010}b", // letters that look alike
    ] {
        assert_eq!(
            b.claim(&ada, name),
            Err(Refused::Book(Error::NotAName)),
            "{name}"
        );
        assert_eq!(b.look_up(name), None);
        assert_eq!(b.book.entry(&b.text(name)), None);
    }
    assert_eq!(b.held(), 0);
}

#[test]
fn a_wallet_without_the_deposit_takes_nothing_and_frees_nothing() {
    let b = book();
    let ada = b.wallet(1);
    b.claim(&ada, "ada").unwrap();
    b.at(TIME + TO_RENEW);
    let poor = b.write_wallet(2, DEPOSIT + KEPT - 1, None);
    let before = b.all_of(&[&ada, &poor]);
    assert_eq!(b.claim(&poor, "ada"), NO_MONEY);
    assert_eq!(b.all_of(&[&ada, &poor]), before);
    let enough = b.write_wallet(3, DEPOSIT + KEPT, None);
    assert_eq!(b.claim(&enough, "ada"), Ok(()));
    assert_eq!(b.money.balance(&enough), KEPT);
}

/// Publishes with these values and answers the contract's own refusal, if any.
fn publish_with(deposit: i128, days_kept: u32) -> Option<u32> {
    let answer = std::panic::catch_unwind(|| {
        let e = new_env();
        let money = Address::generate(&e);
        e.register(
            NameBook,
            NameBookArgs::__constructor(&money, &deposit, &days_kept),
        );
    });
    let words = answer.err()?;
    let words = words.downcast_ref::<std::string::String>().unwrap().clone();
    let after = words.split("Error(Contract, #").nth(1).unwrap();
    Some(after.split(')').next().unwrap().parse().unwrap())
}

#[test]
fn each_value_is_checked_when_it_is_published() {
    for (deposit, days) in [(LOWEST_DEPOSIT, 1), (HIGHEST_DEPOSIT, 30)] {
        assert_eq!(publish_with(deposit, days), None);
    }
    for deposit in [
        i128::MIN,
        -XLM,
        0,
        LOWEST_DEPOSIT - 1,
        HIGHEST_DEPOSIT + 1,
        i128::MAX,
    ] {
        assert_eq!(
            publish_with(deposit, 30),
            Some(Error::DepositOutOfRange as u32)
        );
    }
    for days in [0, 31, u32::MAX] {
        assert_eq!(
            publish_with(DEPOSIT, days),
            Some(Error::DaysOutOfRange as u32)
        );
    }
}

// ---- The latest names ----

/// The places of one reading, and where to go on.
fn places(b: &Book, before: u32, most: u32) -> (List<u32>, u32) {
    let latest = b.book.latest(&before, &most);
    (
        latest.entries.iter().map(|entry| entry.place).collect(),
        latest.next_before,
    )
}

fn numbered(number: u8) -> std::string::String {
    std::format!("name-{number}")
}

#[test]
fn the_latest_names_come_newest_first_twenty_at_a_time() {
    let b = book();
    assert_eq!(places(&b, 0, 20), (vec![], 0));
    for number in 1..=23 {
        b.claim(&b.wallet(number), &numbered(number)).unwrap();
    }
    let newest: List<u32> = (4..=23).rev().collect();
    // The network's own limits for one call hold here, as they do for every call of these tests.
    for most in [20, 21, u32::MAX] {
        assert_eq!(places(&b, 0, most), (newest.clone(), 4));
    }
    assert_eq!(places(&b, 4, 20), (vec![3, 2, 1], 0));
    assert_eq!(places(&b, 0, 2), (vec![23, 22], 22));
    assert_eq!(places(&b, 22, 1), (vec![21], 21));
    assert_eq!(places(&b, 1, 20), (vec![], 0));
    assert_eq!(places(&b, 500, 1), (vec![23], 23));
    assert_eq!(places(&b, 5, 0), (vec![], 5));
}

#[test]
fn a_name_given_back_and_taken_again_is_listed_once_and_as_the_newest() {
    let b = book();
    let wallets: List<Address> = (1..=4).map(|number| b.wallet(number)).collect();
    for (number, wallet) in (1..).zip(&wallets) {
        b.claim(wallet, &numbered(number)).unwrap();
    }
    b.give_back(&wallets[1]).unwrap();
    assert_eq!(places(&b, 0, 20), (vec![4, 3, 1], 0));
    b.claim(&wallets[1], &numbered(2)).unwrap();
    assert_eq!(places(&b, 0, 20), (vec![5, 4, 3, 1], 0));
    // Handed over it keeps its place, and shows its new holder.
    b.give_back(&wallets[3]).unwrap();
    b.hand_over(&wallets[0], &wallets[3]).unwrap();
    assert_eq!(places(&b, 0, 20), (vec![5, 3, 1], 0));
    let oldest = b.book.latest(&2, &1).entries.get_unchecked(0);
    assert_eq!(
        (oldest.holder, oldest.name),
        (wallets[3].clone(), b.text("name-1"))
    );
    // Free and taken by another: the old place is empty.
    b.at(TIME + TO_RENEW);
    b.claim(&wallets[0], &numbered(3)).unwrap();
    assert_eq!(places(&b, 0, 20), (vec![6, 5, 1], 0));
}

/// The last places of one page and the first of the next: nothing is left out, listed twice or changed there.
#[test]
fn the_list_goes_on_from_one_page_to_the_next() {
    let b = book();
    let names = |before: u32, most: u32| -> List<std::string::String> {
        let entries = b.book.latest(&before, &most).entries;
        entries.iter().map(|entry| entry.name.to_string()).collect()
    };
    let named = |places: core::ops::RangeInclusive<u8>| -> List<std::string::String> {
        places.rev().map(numbered).collect()
    };
    for number in 1..=40 {
        b.claim(&b.wallet(number), &numbered(number)).unwrap();
    }
    // The first page is full, and there is no second one yet.
    assert_eq!(
        (names(0, 1), names(41, 1)),
        (named(40..=40), named(40..=40))
    );
    assert!(b.stored::<Bytes>(&DataKey::BookPage(1)).is_none());
    b.claim(&b.wallet(41), &numbered(41)).unwrap();
    assert!(b.stored::<Bytes>(&DataKey::BookPage(1)).is_some());
    b.claim(&b.wallet(42), &numbered(42)).unwrap();

    assert_eq!(places(&b, 0, 3), (vec![42, 41, 40], 40));
    assert_eq!(names(0, 3), named(40..=42));
    assert_eq!(places(&b, 42, 1), (vec![41], 41));
    assert_eq!(places(&b, 41, 1), (vec![40], 40));
    assert_eq!(names(41, 20), named(21..=40));
    assert_eq!(places(&b, 21, 20), ((1..=20).rev().collect(), 0));
    assert_eq!(names(21, 20), named(1..=20));

    // Each side of the edge is emptied alone, and the places beside it stay as they are.
    b.give_back(&b.address(41)).unwrap();
    assert_eq!(names(0, 3), ["name-42", "name-40", "name-39"]);
    b.give_back(&b.address(40)).unwrap();
    assert_eq!(names(0, 3), ["name-42", "name-39", "name-38"]);
    b.give_back(&b.address(1)).unwrap();
    assert_eq!(places(&b, 4, 20), (vec![3, 2], 0));
}

/// The network counts the bytes that a change writes, so a page has one length from its first name on.
#[test]
fn a_page_never_changes_its_length() {
    let b = book();
    let ada = b.wallet(1);
    let length = || b.stored::<Bytes>(&DataKey::BookPage(0)).unwrap().len();
    for name in ["ada", "a-name-of-20-letters", "zoe"] {
        b.claim(&ada, name).unwrap();
        assert_eq!(length(), 40 * 20);
        let listed = b.book.latest(&0, &20).entries;
        assert_eq!(
            (listed.len(), listed.get_unchecked(0).name),
            (1, b.text(name))
        );
        b.give_back(&ada).unwrap();
        assert_eq!(length(), 40 * 20);
    }
}

#[test]
fn however_many_names_were_given_back_a_reading_looks_at_forty_places() {
    for (gaps, first, next) in [(39, vec![1], 0), (40, vec![], 2), (41, vec![], 3)] {
        let b = book();
        b.claim(&b.wallet(1), "oldest").unwrap();
        let ada = b.wallet(2);
        for _ in 0..gaps {
            b.claim(&ada, "ada").unwrap();
            b.give_back(&ada).unwrap();
        }
        assert_eq!(places(&b, 0, 20), (first, next));
        if next > 0 {
            assert_eq!(places(&b, next, 20), (vec![1], 0));
        }
    }
}

// ---- Any order of calls ----

/// What the book should hold, kept beside its own records.
struct Expected {
    /// For each name: its holder and its end.
    names: [Option<(usize, u64)>; 5],
    balances: [i128; 4],
    /// The most each wallet can hold.
    fits: [i128; 4],
    waiting: [i128; 4],
}

impl Expected {
    fn name_of(&self, who: usize) -> Option<usize> {
        self.names
            .iter()
            .position(|name| name.is_some_and(|(holder, _)| holder == who))
    }
    fn send_back(&mut self, who: usize) {
        if self.balances[who] + DEPOSIT <= self.fits[who] {
            self.balances[who] += DEPOSIT;
        } else {
            self.waiting[who] += DEPOSIT;
        }
    }
}

#[test]
fn no_order_of_calls_breaks_the_book_or_loses_a_deposit() {
    const NAMES: [&str; 5] = ["ada", "bob", "carol", "dora", "emre"];
    let time = DAY_IN_SECONDS;
    let mut met: List<Result<(), Refused>> = vec![];
    let mut most_waiting = 0;
    for seed in 1..=6_u64 {
        let b = book_with(DEPOSIT, 1);
        let start = [100 * XLM, 100 * XLM, 12 * XLM, 6 * XLM];
        let wallets: List<Address> = (0..4)
            .map(|who| b.write_wallet(who as u8 + 1, start[who], None))
            .collect();
        let mut x = Expected {
            names: [None; 5],
            balances: start,
            fits: [i128::MAX; 4],
            waiting: [0; 4],
        };
        let mut second = 0;
        // A small fixed-seed generator (xorshift), so a failure can be run again.
        let mut state = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15);
        let mut next = |below: usize| {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            (state % below as u64) as usize
        };
        for _ in 0..150 {
            let who = next(4);
            let now = NOW + second;
            let free = |end: u64| now >= end + TO_RENEW;
            let own = x.name_of(who);
            let own_end = own.map(|name| x.names[name].unwrap().1);
            let (expected, answer) = match next(9) {
                0..=2 => {
                    let name = next(5);
                    let wanted = x.names[name];
                    let answer = b.claim(&wallets[who], NAMES[name]);
                    let expected = if own_end.is_some_and(|end| !free(end)) {
                        ALREADY
                    } else if wanted.is_some_and(|(_, end)| !free(end)) {
                        NOT_FREE
                    } else {
                        let back = own.is_some() && x.balances[who] + DEPOSIT <= x.fits[who];
                        let has = x.balances[who] + if back { DEPOSIT } else { 0 };
                        if has >= DEPOSIT + KEPT {
                            if let Some(old) = own {
                                x.names[old] = None;
                                x.send_back(who);
                            }
                            if let Some((holder, _)) = x.names[name] {
                                x.send_back(holder);
                            }
                            x.balances[who] -= DEPOSIT;
                            x.names[name] = Some((who, now + time));
                            Ok(())
                        } else {
                            NO_MONEY
                        }
                    };
                    (expected, answer)
                }
                3 => {
                    let answer = b.renew(&wallets[who]);
                    let expected = match own_end {
                        None => NO_NAME,
                        Some(end) if free(end) => TOO_LATE,
                        Some(_) => {
                            x.names[own.unwrap()] = Some((who, now + time));
                            Ok(())
                        }
                    };
                    (expected, answer)
                }
                4 => {
                    let answer = b.give_back(&wallets[who]);
                    let expected = if own.is_none() {
                        NO_NAME
                    } else if x.balances[who] + DEPOSIT > x.fits[who] {
                        NO_MONEY
                    } else {
                        x.balances[who] += DEPOSIT;
                        x.names[own.unwrap()] = None;
                        Ok(())
                    };
                    (expected, answer)
                }
                5 => {
                    let to = next(4);
                    let answer = b.hand_over(&wallets[who], &wallets[to]);
                    let others = x.name_of(to);
                    let expected = match own_end {
                        None => NO_NAME,
                        Some(end) if now >= end => ENDED,
                        Some(_) if others.is_some_and(|n| !free(x.names[n].unwrap().1)) => {
                            OTHER_HAS
                        }
                        Some(end) => {
                            if let Some(old) = others {
                                x.names[old] = None;
                                x.send_back(to);
                            }
                            x.names[own.unwrap()] = Some((to, end));
                            Ok(())
                        }
                    };
                    (expected, answer)
                }
                6 => {
                    let answer = b.collect(&wallets[who]);
                    let expected = if x.waiting[who] == 0 {
                        NOTHING
                    } else if x.balances[who] + x.waiting[who] > x.fits[who] {
                        NO_MONEY
                    } else {
                        x.balances[who] += x.waiting[who];
                        x.waiting[who] = 0;
                        Ok(())
                    };
                    (expected, answer)
                }
                7 => {
                    // A wallet fills up with its own offers, or gets its room back.
                    let room = (next(2) == 0).then_some(3 * XLM);
                    b.set_room(who as u8 + 1, room);
                    x.fits[who] = room.map_or(i128::MAX, |room| x.balances[who] + room);
                    (Ok(()), Ok(()))
                }
                _ => {
                    // Often to an edge of some name, or one second to a side of it.
                    let edge = x.names[next(5)].map(|(_, end)| end - NOW + [0, TO_RENEW][next(2)]);
                    second = match edge {
                        Some(edge) if edge > second + 1 => edge + next(3) as u64 - 1,
                        _ => second + next(DAY_IN_SECONDS as usize) as u64,
                    };
                    b.at(second);
                    (Ok(()), Ok(()))
                }
            };
            assert_eq!(answer, expected);
            if !met.contains(&answer) {
                met.push(answer);
            }

            // Money in is money out and money held, for each wallet and for the book.
            let now = NOW + second;
            let in_book = x.names.iter().flatten().count();
            let waiting: i128 = x.waiting.iter().sum();
            most_waiting = most_waiting.max(waiting);
            assert_eq!(b.held(), in_book as i128 * DEPOSIT + waiting);
            assert_eq!(
                b.held() + b.wallets_hold(&wallets),
                start.iter().sum::<i128>()
            );
            let overview = b.book.overview();
            assert_eq!(
                (overview.names, overview.waiting),
                (in_book as u32, waiting)
            );

            // Both directions agree, in the answers and in the records behind them.
            for (who, wallet) in wallets.iter().enumerate() {
                assert_eq!(b.money.balance(wallet), x.balances[who]);
                assert_eq!(b.waiting(wallet), x.waiting[who]);
                let own = x.name_of(who).map(|name| b.text(NAMES[name]));
                let (kept, running) = b.e.as_contract(&b.book.address, || {
                    let kept = name_held_by(&b.e, wallet);
                    (
                        kept.clone(),
                        kept.filter(|name| is_running(&b.e, &find(&b.e, name).unwrap())),
                    )
                });
                assert_eq!(kept, own);
                assert_eq!(b.book.name_of(wallet), running);
            }
            let mut listed = 0;
            for (name, record) in NAMES.iter().zip(x.names) {
                let entry = b.book.entry(&b.text(name));
                assert_eq!(
                    entry
                        .as_ref()
                        .map(|entry| (entry.holder.clone(), entry.ends_at)),
                    record.map(|(who, end)| (wallets[who].clone(), end))
                );
                let holder = record
                    .filter(|(_, end)| now < *end)
                    .map(|(who, _)| wallets[who].clone());
                assert_eq!(b.look_up(name), holder);
                if let Some(holder) = holder {
                    assert_eq!(b.name_of(&holder).as_deref(), Some(*name));
                }
                listed += entry.is_some() as usize;
            }
            assert_eq!(b.all_listed(), listed);
        }
    }
    // The loop is worth something only if it met every end a call can have here.
    for end in [
        Ok(()),
        NOT_FREE,
        ALREADY,
        NO_NAME,
        TOO_LATE,
        ENDED,
        OTHER_HAS,
        NOTHING,
        NO_MONEY,
    ] {
        assert!(met.contains(&end), "never met: {end:?}");
    }
    assert!(most_waiting > DEPOSIT);
}

impl Book {
    fn wallets_hold(&self, wallets: &[Address]) -> i128 {
        wallets
            .iter()
            .map(|wallet| self.money.balance(wallet))
            .sum()
    }
    /// Reads the whole list and checks that no name is in it twice and each place is lower than the one before.
    fn all_listed(&self) -> usize {
        let (mut before, mut below, mut names) = (0, u32::MAX, List::new());
        loop {
            let latest = self.book.latest(&before, &3);
            for entry in latest.entries.iter() {
                assert!(entry.place < below && !names.contains(&entry.name));
                assert_eq!(self.book.entry(&entry.name), Some(entry.clone()));
                below = entry.place;
                names.push(entry.name);
            }
            if latest.next_before == 0 {
                return names.len();
            }
            before = latest.next_before;
        }
    }
}

// ---- Those who follow the book, and contracts that ask it ----

#[test]
fn each_change_is_told_to_those_who_follow_the_contract() {
    let b = book();
    let (ada, bob) = (b.wallet(1), b.wallet(2));
    let name = b.text("ada");
    let to_xdr =
        |event: &dyn Fn(&Env, &Address) -> xdr::ContractEvent| event(&b.e, &b.book.address);
    let told = |events: List<xdr::ContractEvent>| {
        let all = b.e.events().all().filter_by_contract(&b.book.address);
        assert_eq!(all.events(), events);
    };
    let taken = |holder: &Address, ends_at| {
        let event = Taken {
            name: name.clone(),
            holder: holder.clone(),
            ends_at,
        };
        to_xdr(&|e, id| event.to_xdr(e, id))
    };
    let freed = |holder: &Address| {
        let event = Freed {
            name: name.clone(),
            holder: holder.clone(),
        };
        to_xdr(&|e, id| event.to_xdr(e, id))
    };
    b.book.claim(&ada, &name);
    told(vec![taken(&ada, NOW + TIME)]);
    b.at(5);
    b.book.renew(&ada);
    let renewed = Renewed {
        name: name.clone(),
        ends_at: NOW + 5 + TIME,
    };
    told(vec![to_xdr(&|e, id| renewed.to_xdr(e, id))]);

    b.set_room(1, Some(0));
    b.at(5 + TIME + TO_RENEW);
    b.book.claim(&bob, &name);
    let waits = DepositWaits {
        wallet: ada.clone(),
        amount: DEPOSIT,
    };
    let end = NOW + 5 + TIME + TO_RENEW + TIME;
    told(vec![
        freed(&ada),
        taken(&bob, end),
        to_xdr(&|e, id| waits.to_xdr(e, id)),
    ]);
    b.set_room(1, None);
    b.book.collect(&ada);
    let collected = DepositCollected {
        wallet: ada.clone(),
        amount: DEPOSIT,
    };
    told(vec![to_xdr(&|e, id| collected.to_xdr(e, id))]);

    b.book.hand_over(&bob, &ada);
    let handed_over = HandedOver {
        name: name.clone(),
        from: bob,
        to: ada.clone(),
    };
    told(vec![to_xdr(&|e, id| handed_over.to_xdr(e, id))]);
    b.book.give_back(&ada);
    told(vec![freed(&ada)]);
}

/// The example at the top of `lib.rs`, as another contract would have it.
#[contractclient(name = "BookClient")]
#[allow(dead_code)]
pub trait BookCalls {
    fn look_up(e: Env, name: String) -> Option<Address>;
}

#[contract]
pub struct OtherContract;

#[contractimpl]
impl OtherContract {
    pub fn who_is(e: &Env, book: Address, name: String) -> Option<Address> {
        BookClient::new(e, &book).look_up(&name)
    }
}

#[test]
fn another_contract_asks_the_book() {
    let b = book();
    let ada = b.wallet(1);
    b.claim(&ada, "ada").unwrap();
    let other = OtherContractClient::new(&b.e, &b.e.register(OtherContract, ()));
    let long = "a".repeat(300);
    let who_is = |name: &str| other.who_is(&b.book.address, &b.text(name));
    assert_eq!(who_is("ada"), Some(ada));
    // A name nobody holds, and text that is no name, answer nothing: they never stop the contract that asks.
    assert_eq!(who_is("bob"), None);
    assert_eq!(who_is("Ada"), None);
    assert_eq!(who_is(&long), None);
    b.at(TIME);
    assert_eq!(who_is("ada"), None);
}

// ---- Its life, and what that costs ----

#[test]
fn each_change_keeps_the_contract_alive_and_none_pays_for_weeks() {
    let b = book();
    let life = || b.e.deployer().get_contract_instance_ttl(&b.book.address);
    // The publish gave it two weeks, and a call right after it adds no life.
    assert_eq!(life(), PUBLISH_KEEP);
    let ada = b.wallet(1);
    b.claim(&ada, "ada").unwrap();
    assert_eq!(life(), PUBLISH_KEEP);
    // A ledger more than six days left: still nothing added.
    let ledger = LEDGER + PUBLISH_KEEP - CONTRACT_TOP_UP_BELOW;
    b.e.ledger().set_sequence_number(ledger - 1);
    b.renew(&ada).unwrap();
    assert_eq!(life(), CONTRACT_TOP_UP_BELOW + 1);
    // Six days left: back to seven, and no more.
    b.e.ledger().set_sequence_number(ledger);
    b.renew(&ada).unwrap();
    assert_eq!(life(), CONTRACT_KEEP);

    // Each other change does the same.
    let bob = b.wallet(2);
    let next_top_up = |step: u32| {
        let ledger = ledger + step * (CONTRACT_KEEP - CONTRACT_TOP_UP_BELOW);
        b.e.ledger().set_sequence_number(ledger);
        assert_eq!(life(), CONTRACT_TOP_UP_BELOW);
    };
    next_top_up(1);
    b.hand_over(&ada, &bob).unwrap();
    assert_eq!(life(), CONTRACT_KEEP);
    next_top_up(2);
    b.give_back(&bob).unwrap();
    assert_eq!(life(), CONTRACT_KEEP);
    next_top_up(3);
    b.claim(&bob, "bob").unwrap();
    assert_eq!(life(), CONTRACT_KEEP);
    // Bob's deposit cannot reach him, and waits while Ada takes his name.
    b.set_room(2, Some(0));
    b.e.ledger().set_timestamp(NOW + TIME + TO_RENEW);
    b.claim(&ada, "bob").unwrap();
    b.set_room(2, None);
    next_top_up(4);
    b.collect(&bob).unwrap();
    assert_eq!(life(), CONTRACT_KEEP);
}

impl Book {
    fn life(&self, key: DataKey) -> u32 {
        self.e.as_contract(&self.book.address, || {
            self.e.storage().persistent().get_ttl(&key)
        })
    }
    /// The life of a name's two records, which is always one and the same, and here also the life of its page.
    fn life_of(&self, name: &str) -> u32 {
        let entry = self.book.entry(&self.text(name)).unwrap();
        let life = self.life(DataKey::BookName(entry.name));
        assert_eq!(self.life(DataKey::BookNameOf(entry.holder)), life);
        assert_eq!(self.life(spot(entry.place).0), life);
        life
    }
}

#[test]
fn a_names_records_live_until_three_days_after_it_is_free() {
    let b = book();
    let (ada, bob) = (b.wallet(1), b.wallet(2));
    b.claim(&ada, "ada").unwrap();
    assert_eq!(b.life_of("ada"), (30 + 3 + 3) * DAY);
    // The end is fixed: after ten days a new holder's record lives to it too, and nothing gets longer.
    b.at(10 * DAY_IN_SECONDS);
    b.hand_over(&ada, &bob).unwrap();
    assert_eq!(b.life_of("ada"), 26 * DAY);
    // A renewal adds just the days by which it moves the end.
    b.renew(&bob).unwrap();
    assert_eq!(b.life_of("ada"), 36 * DAY);

    b.set_room(2, Some(0));
    b.at(43 * DAY_IN_SECONDS);
    b.claim(&ada, "ada").unwrap();
    assert_eq!(b.life(DataKey::BookWaiting(bob)), WAITING_KEEP);
}

/// A page's life only grows, and it always reaches the last name on it, wherever that name stands.
#[test]
fn a_page_lives_as_long_as_the_last_name_on_it() {
    let b = book();
    let page = || b.life(DataKey::BookPage(0));
    let name = |name: &str| b.life(DataKey::BookName(b.text(name)));
    let (ada, bob, cem, dora) = (b.wallet(1), b.wallet(2), b.wallet(3), b.wallet(4));
    for (wallet, name) in [(&ada, "ada"), (&bob, "bob"), (&cem, "cem")] {
        b.claim(wallet, name).unwrap();
    }
    assert_eq!(page(), 36 * DAY);
    // A name that ends later takes the page with it. An earlier one, or one that leaves, takes nothing away.
    b.at(10 * DAY_IN_SECONDS);
    b.claim(&dora, "dora").unwrap();
    assert_eq!((page(), name("ada")), (36 * DAY, 26 * DAY));
    b.give_back(&dora).unwrap();
    b.hand_over(&ada, &dora).unwrap();
    assert_eq!((page(), name("ada")), (36 * DAY, 26 * DAY));
    // Only Bob, in the middle, goes on renewing. All the others are gone.
    for day in [28, 56] {
        b.at(day * DAY_IN_SECONDS);
        b.renew(&bob).unwrap();
        assert_eq!((page(), name("bob")), (36 * DAY, 36 * DAY));
    }
    b.give_back(&dora).unwrap();
    b.give_back(&cem).unwrap();
    assert_eq!((page(), name("bob")), (36 * DAY, 36 * DAY));

    // The last ledger of his records, and a month after it: they sleep, and are listed all the same.
    b.at((56 + 36) * DAY_IN_SECONDS);
    assert_eq!((page(), name("bob")), (0, 0));
    assert_eq!(places(&b, 0, 20), (vec![2], 0));
    b.at((56 + 66) * DAY_IN_SECONDS);
    assert_eq!(places(&b, 0, 20), (vec![2], 0));
    b.claim(&dora, "bob").unwrap();
    assert_eq!(places(&b, 0, 20), (vec![5], 0));
    assert_eq!((page(), name("bob")), (36 * DAY, 36 * DAY));
}

/// The rent in the network's fee for the last call, by the SDK's price list: good to compare two
/// calls, never a sum to tell a person.
fn rent(b: &Book) -> i64 {
    b.e.cost_estimate().fee().persistent_entry_rent
}

#[test]
fn a_name_that_slept_for_a_year_still_answers_and_a_claim_wakes_it_for_little() {
    let b = book();
    let (ada, bob, carol) = (b.wallet(1), b.wallet(2), b.wallet(3));
    b.claim(&ada, "ada").unwrap();
    // A year later both records and their page sleep. Another claim has just woken the contract itself.
    let year = 365 * DAY_IN_SECONDS;
    b.at(year);
    b.claim(&b.wallet(4), "dora").unwrap();
    let entry = b.book.entry(&b.text("ada")).unwrap();
    assert_eq!((entry.holder, entry.free), (ada.clone(), true));

    b.claim(&bob, "bob").unwrap();
    let new_name = rent(&b);
    b.claim(&carol, "ada").unwrap();
    let slept_name = rent(&b);
    assert_eq!(b.money.balance(&ada), 100 * XLM);
    assert_eq!(b.name_of(&ada), None);
    assert_eq!(b.life_of("ada"), 36 * DAY);

    // Half a day later the contract needs nothing, and a renewal pays for half a day of the name's records
    // and their page, not for the whole life again.
    b.at(year + DAY_IN_SECONDS / 2);
    b.renew(&bob).unwrap();
    let renewal = rent(&b);
    std::println!("rent: new name {new_name}, slept name {slept_name}, renewal {renewal}");
    assert!(slept_name < 2 * new_name);
    assert!(renewal * 10 < new_name);
}
