//! A shared book of names: a short name such as `ada` in place of a wallet's
//! 56-character address, for every app and every contract that asks.
//!
//! A wallet takes a free name for some days and leaves a deposit with this
//! contract. It can renew the name, give it back or hand it to another wallet.
//! When the time ends, the name stops answering at once. For three more days
//! only its holder can renew it; after that anyone may take it. The deposit
//! goes back to the holder when the name is given back or taken by another.
//!
//! Who can move what:
//!  - only a wallet's own signature takes, renews, gives back or hands over its name;
//!  - a deposit goes only to the wallet that holds the name it was left for;
//!  - nobody is the owner: no call takes a name before its time, or a deposit.
//!
//! A name says nothing about who a person is: anyone can take any free name.
//!
//! Another contract asks the book like this. Keep the book's address from your
//! own constructor:
//!
//! ```rust
//! #[contractclient(name = "BookClient")]
//! pub trait Book {
//!     fn look_up(e: Env, name: String) -> Option<Address>;
//! }
//!
//! // Inside one of your calls:
//! let wallet = BookClient::new(e, &book).look_up(&String::from_str(e, "ada"));
//! match wallet {
//!     Some(wallet) => { /* the wallet that holds the name now */ }
//!     None => { /* nobody holds it: never guess an address */ }
//! }
//! ```
//!
//! Amounts are whole numbers of the test money's smallest unit (10,000,000 of
//! them make one test XLM). Times are the network's own clock, in seconds.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error,
    token::TokenClient, Address, Bytes, Env, IntoVal, String, Val, Vec,
};

#[cfg(test)]
mod test;

/// One day of ledgers: one closes about every five seconds.
const DAY: u32 = 17_280;
const LEDGER_SECONDS: u64 = 5;
const DAY_IN_SECONDS: u64 = 24 * 60 * 60;

/// The deposit is 1 to 1,000 test XLM. The network opens a wallet again with 1, so a
/// deposit of at least that reaches a holder whose wallet was closed.
pub const LOWEST_DEPOSIT: i128 = 10_000_000;
pub const HIGHEST_DEPOSIT: i128 = 1_000 * 10_000_000;
/// The longest time a name is kept without a renewal, in days.
pub const MOST_DAYS_KEPT: u32 = 30;
/// For these days after the end only the holder can renew the name, and nobody can take it.
pub const DAYS_TO_RENEW: u32 = 3;
/// How long a name is, in letters.
pub const SHORTEST_NAME: usize = 3;
pub const LONGEST_NAME: usize = 20;
/// The most names one reading answers, and the most places of the book it looks at for them.
pub const MOST_LISTED: u32 = 20;
pub const MOST_LOOKED_AT: u32 = 40;
/// The list of the names keeps its places in pages of this many.
const PLACES_ON_PAGE: u32 = 40;

/// The life the constructor gives the contract, which the publish pays once.
const PUBLISH_KEEP: u32 = 14 * DAY;
/// A call tops the contract up only when this much or less is left...
const CONTRACT_TOP_UP_BELOW: u32 = 6 * DAY;
/// ...and then to this, so no call pays for more than a week of its life.
const CONTRACT_KEEP: u32 = 7 * DAY;
/// The same for the record of a waiting deposit: at 29 days left or less, back to 30.
const WAITING_TOP_UP_BELOW: u32 = 29 * DAY;
const WAITING_KEEP: u32 = 30 * DAY;
/// A name's records live this many days after the last one on which it can be renewed.
const SPARE_DAYS: u32 = 3;

/// Every refusal this contract makes, numbered from 900. The test money's own
/// refusals (1 to 15) also reach the caller: 10 is a wallet without enough test XLM.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The constructor's deposit was not `LOWEST_DEPOSIT` to `HIGHEST_DEPOSIT`.
    DepositOutOfRange = 900,
    /// The constructor's days were not 1 to `MOST_DAYS_KEPT`.
    DaysOutOfRange = 901,
    /// Not a name: see `is_a_name`.
    NotAName = 902,
    /// Another wallet holds this name, or its three days to renew are not over.
    NameNotFree = 903,
    /// This wallet already has a name. It has to give it back first, also in the three days after its end.
    AlreadyHasName = 904,
    /// This wallet has no name in the book.
    HasNoName = 905,
    /// The three days to renew are over, so the name is free for anyone.
    TooLateToRenew = 906,
    /// The name's time has ended: renew it before handing it over.
    NameEnded = 907,
    /// The other wallet already has a name, or can still renew its old one.
    OtherHasName = 908,
    /// No deposit is waiting for this wallet.
    NothingWaiting = 909,
    /// The book cannot hold a name itself: it could never give it back, so the deposit would stay here for good.
    HandedToBook = 910,
}

/// The book, as a page reads it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Overview {
    /// The test money's contract.
    pub money_contract: Address,
    /// What a wallet leaves for a name, and gets back.
    pub deposit: i128,
    pub days_kept: u32,
    /// How many names are in the book, with those whose time ended and that nobody has taken since.
    pub names: u32,
    /// The deposits that wait for `collect`, in all.
    pub waiting: i128,
    /// The network's time at this reading.
    pub now: u64,
}

/// One name of the book, as a page reads it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Entry {
    pub name: String,
    pub holder: Address,
    /// Its place in the book: a name taken later has a higher one.
    pub place: u32,
    /// The first second in which the name no longer answers, unless it is renewed before.
    pub ends_at: u64,
    /// The first second in which anyone may take it.
    pub free_at: u64,
    /// Whether the name answers now, and whether anyone may take it now. Between the two, neither is so.
    pub running: bool,
    pub free: bool,
}

/// Some names of the book, the newest first.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Latest {
    pub entries: Vec<Entry>,
    /// Ask again with this to go on; 0 at the end of the book.
    pub next_before: u32,
}

/// The values the contract was published with.
#[contracttype]
#[derive(Clone)]
struct Rules {
    money_contract: Address,
    deposit: i128,
    days_kept: u32,
}

/// What changes with every name: kept beside the rules.
#[contracttype]
#[derive(Clone, Default)]
struct Counts {
    names: u32,
    waiting: i128,
    /// The last place given. A place is never given twice, so a name that was given back leaves a gap.
    last_place: u32,
}

/// One name's record.
#[contracttype]
#[derive(Clone)]
struct Held {
    holder: Address,
    place: u32,
    ends_at: u64,
}

// Each key carries the app's own word, so none is one of OpenZeppelin's.
#[contracttype]
#[derive(Clone)]
enum DataKey {
    BookRules,
    BookCounts,
    /// A name's record. The next one always changes with it.
    BookName(String),
    /// The name that a wallet holds.
    BookNameOf(Address),
    /// The names at `PLACES_ON_PAGE` places, for the list of the latest. The first page is 0.
    BookPage(u32),
    /// What waits for a wallet whose deposit could not be sent.
    BookWaiting(Address),
}

/// A wallet took a free name.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Taken {
    #[topic]
    pub name: String,
    pub holder: Address,
    pub ends_at: u64,
}

/// The holder moved the name's end.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Renewed {
    #[topic]
    pub name: String,
    pub ends_at: u64,
}

/// The name and its deposit went to another wallet.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct HandedOver {
    #[topic]
    pub name: String,
    pub from: Address,
    pub to: Address,
}

/// The name left the book: its holder gave it back, or it was free and the name or its holder was wanted for another.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Freed {
    #[topic]
    pub name: String,
    pub holder: Address,
}

/// A deposit could not be sent to `wallet`, and waits here for it.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DepositWaits {
    #[topic]
    pub wallet: Address,
    pub amount: i128,
}

/// What waited was sent.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DepositCollected {
    #[topic]
    pub wallet: Address,
    pub amount: i128,
}

#[contract]
pub struct NameBook;

#[contractimpl]
impl NameBook {
    /// Runs once, when the contract is published: checks and stores its values, and keeps it alive two weeks.
    pub fn __constructor(e: &Env, money_contract: Address, deposit: i128, days_kept: u32) {
        if !(LOWEST_DEPOSIT..=HIGHEST_DEPOSIT).contains(&deposit) {
            panic_with_error!(e, Error::DepositOutOfRange);
        }
        if days_kept == 0 || days_kept > MOST_DAYS_KEPT {
            panic_with_error!(e, Error::DaysOutOfRange);
        }
        let rules = Rules {
            money_contract,
            deposit,
            days_kept,
        };
        e.storage().instance().set(&DataKey::BookRules, &rules);
        e.storage()
            .instance()
            .extend_ttl(PUBLISH_KEEP, PUBLISH_KEEP);
    }

    /// The wallet only, signing this call: takes a free name and leaves the deposit.
    /// If the name, or this wallet's own old one, was free but still in the book, that deposit goes back to its holder.
    pub fn claim(e: &Env, wallet: Address, name: String) -> Result<(), Error> {
        wallet.require_auth();
        if !is_a_name(&name) {
            return Err(Error::NotAName);
        }
        let own_name = name_held_by(e, &wallet);
        let owed = [
            clear_if_free(e, own_name, Error::AlreadyHasName)?,
            clear_if_free(e, Some(name.clone()), Error::NameNotFree)?,
        ];

        let mut counts = counts(e);
        counts.names += 1;
        counts.last_place += 1;
        let held = Held {
            holder: wallet.clone(),
            place: counts.last_place,
            ends_at: end_from_now(e),
        };
        keep_counts(e, &counts);
        write_place(e, held.place, Some(&name));
        keep_name(e, &name, &held);
        Taken {
            name,
            holder: wallet.clone(),
            ends_at: held.ends_at,
        }
        .publish(e);

        // The book is written; now the money. What goes back goes first, so a wallet
        // that changes its name needs no second deposit.
        for holder in owed.into_iter().flatten() {
            send_back(e, holder);
        }
        let rules = rules(e);
        TokenClient::new(e, &rules.money_contract).transfer(
            &wallet,
            e.current_contract_address(),
            &rules.deposit,
        );
        keep_contract_alive(e);
        Ok(())
    }

    /// The holder only, signing this call: the name's time starts again from now. Possible until it is free for others.
    pub fn renew(e: &Env, wallet: Address) -> Result<(), Error> {
        wallet.require_auth();
        let (name, mut held) = held_by(e, &wallet)?;
        if is_free(e, &held) {
            return Err(Error::TooLateToRenew);
        }
        held.ends_at = end_from_now(e);
        keep_name(e, &name, &held);
        Renewed {
            name,
            ends_at: held.ends_at,
        }
        .publish(e);
        keep_contract_alive(e);
        Ok(())
    }

    /// The holder only, signing this call: the name leaves the book and the deposit goes back to this wallet.
    /// Possible at any time, also long after the end, while no other wallet has taken the name.
    pub fn give_back(e: &Env, wallet: Address) -> Result<(), Error> {
        wallet.require_auth();
        let (name, held) = held_by(e, &wallet)?;
        clear(e, name, held);
        let rules = rules(e);
        TokenClient::new(e, &rules.money_contract).transfer(
            &e.current_contract_address(),
            &wallet,
            &rules.deposit,
        );
        keep_contract_alive(e);
        Ok(())
    }

    /// The holder only, signing this call: the name goes to `to` with its deposit and its end. `to` is not asked, and may give it back.
    pub fn hand_over(e: &Env, wallet: Address, to: Address) -> Result<(), Error> {
        wallet.require_auth();
        if to == e.current_contract_address() {
            return Err(Error::HandedToBook);
        }
        let (name, mut held) = held_by(e, &wallet)?;
        if !is_running(e, &held) {
            return Err(Error::NameEnded);
        }
        let owed = clear_if_free(e, name_held_by(e, &to), Error::OtherHasName)?;
        e.storage()
            .persistent()
            .remove(&DataKey::BookNameOf(wallet.clone()));
        held.holder = to.clone();
        keep_name(e, &name, &held);
        HandedOver {
            name,
            from: wallet,
            to,
        }
        .publish(e);
        if let Some(holder) = owed {
            send_back(e, holder);
        }
        keep_contract_alive(e);
        Ok(())
    }

    /// Anyone: sends the deposits that wait for `wallet` to that wallet, and nowhere else.
    pub fn collect(e: &Env, wallet: Address) -> Result<(), Error> {
        let waiting = waiting_for(e, &wallet);
        if waiting == 0 {
            return Err(Error::NothingWaiting);
        }
        e.storage()
            .persistent()
            .remove(&DataKey::BookWaiting(wallet.clone()));
        let mut counts = counts(e);
        counts.waiting -= waiting;
        keep_counts(e, &counts);
        TokenClient::new(e, &rules(e).money_contract).transfer(
            &e.current_contract_address(),
            &wallet,
            &waiting,
        );
        DepositCollected {
            wallet,
            amount: waiting,
        }
        .publish(e);
        keep_contract_alive(e);
        Ok(())
    }

    /// Anyone: the wallet that holds `name` now, or nothing. Also for other contracts.
    pub fn look_up(e: &Env, name: String) -> Option<Address> {
        let held = find(e, &name)?;
        is_running(e, &held).then_some(held.holder)
    }

    /// Anyone: the name that `wallet` holds now, or nothing. `look_up` of it answers the same wallet.
    pub fn name_of(e: &Env, wallet: Address) -> Option<String> {
        let (name, held) = held_by(e, &wallet).ok()?;
        is_running(e, &held).then_some(name)
    }

    /// Anyone: what the book holds under `name`, also after its end, or nothing.
    pub fn entry(e: &Env, name: String) -> Option<Entry> {
        let held = find(e, &name)?;
        Some(entry_of(e, name, held))
    }

    /// Anyone: the same for the name that `wallet` took, until it gives the name back or another takes it.
    pub fn holding(e: &Env, wallet: Address) -> Option<Entry> {
        let (name, held) = held_by(e, &wallet).ok()?;
        Some(entry_of(e, name, held))
    }

    /// Anyone: the test money that `collect` would send to `wallet`.
    pub fn waiting(e: &Env, wallet: Address) -> i128 {
        waiting_for(e, &wallet)
    }

    /// Anyone: the values of the book, how many names it holds, and the network's clock.
    pub fn overview(e: &Env) -> Overview {
        let Rules {
            money_contract,
            deposit,
            days_kept,
        } = rules(e);
        let Counts { names, waiting, .. } = counts(e);
        Overview {
            money_contract,
            deposit,
            days_kept,
            names,
            waiting,
            now: e.ledger().timestamp(),
        }
    }

    /// Anyone: names in places below `before`, newest first; 0 starts from the newest. At most `most`, and never more than `MOST_LISTED`.
    ///
    /// It looks at `MOST_LOOKED_AT` places at most, so where many names were given
    /// back an answer can be short, or empty, before the end: `next_before` goes on.
    pub fn latest(e: &Env, before: u32, most: u32) -> Latest {
        let last = counts(e).last_place;
        let mut place = if before == 0 {
            last
        } else {
            last.min(before - 1)
        };
        let stop = place.saturating_sub(MOST_LOOKED_AT);
        let mut entries = Vec::new(e);
        while place > stop && entries.len() < most.min(MOST_LISTED) {
            if let Some(name) = name_at(e, place) {
                let held = find(e, &name).unwrap();
                entries.push_back(entry_of(e, name, held));
            }
            place -= 1;
        }
        Latest {
            entries,
            next_before: if place == 0 { 0 } else { place + 1 },
        }
    }
}

/// A name is 3 to 20 of the letters a to z, the digits 0 to 9 and `-`. It starts with a letter,
/// does not end with `-` and has no two of them together. No capital, space or accented letter
/// is a name, so no two names differ only in those.
fn is_a_name(name: &String) -> bool {
    let length = name.len() as usize;
    if !(SHORTEST_NAME..=LONGEST_NAME).contains(&length) {
        return false;
    }
    let mut letters = [0_u8; LONGEST_NAME];
    let letters = &mut letters[..length];
    name.copy_into_slice(letters);
    letters[0].is_ascii_lowercase()
        && letters[length - 1] != b'-'
        && !letters.windows(2).any(|two| two == b"--")
        && letters
            .iter()
            .all(|letter| matches!(letter, b'a'..=b'z' | b'0'..=b'9' | b'-'))
}

// ---- The clock: every call asks these two, so all see a name change in the same second ----

/// The name answers: before its end.
fn is_running(e: &Env, held: &Held) -> bool {
    e.ledger().timestamp() < held.ends_at
}

/// Anyone may take the name: from the second its days to renew are over.
fn is_free(e: &Env, held: &Held) -> bool {
    e.ledger().timestamp() >= free_at(held)
}

fn free_at(held: &Held) -> u64 {
    held.ends_at + u64::from(DAYS_TO_RENEW) * DAY_IN_SECONDS
}

fn end_from_now(e: &Env) -> u64 {
    e.ledger().timestamp() + u64::from(rules(e).days_kept) * DAY_IN_SECONDS
}

// ---- The book: a name's two records are written and removed only here, together, and its place is emptied with them ----

fn find(e: &Env, name: &String) -> Option<Held> {
    if !is_a_name(name) {
        return None;
    }
    e.storage()
        .persistent()
        .get(&DataKey::BookName(name.clone()))
}

fn name_held_by(e: &Env, wallet: &Address) -> Option<String> {
    e.storage()
        .persistent()
        .get(&DataKey::BookNameOf(wallet.clone()))
}

/// The wallet's name and its record, also after its end.
fn held_by(e: &Env, wallet: &Address) -> Result<(String, Held), Error> {
    let name = name_held_by(e, wallet).ok_or(Error::HasNoName)?;
    let held = find(e, &name).unwrap();
    Ok((name, held))
}

/// Writes a name's records, and keeps them and its page until its days to renew are over and `SPARE_DAYS` more.
///
/// That moment is fixed by the name's end, so this is not a rolling life: a
/// renewal pays only for the time by which it moves the end. A page's life only
/// grows, so it reaches the last name on it. A renewed name keeps its place,
/// so its page is not written here.
fn keep_name(e: &Env, name: &String, held: &Held) {
    let until = free_at(held) + u64::from(SPARE_DAYS) * DAY_IN_SECONDS;
    let life = (until - e.ledger().timestamp()).div_ceil(LEDGER_SECONDS) as u32;
    keep_record(e, &DataKey::BookName(name.clone()), held, life, life);
    let of_wallet = DataKey::BookNameOf(held.holder.clone());
    keep_record(e, &of_wallet, name, life, life);
    let (page, _) = spot(held.place);
    e.storage().persistent().extend_ttl(&page, life, life);
}

/// Takes a name out of the book. Its deposit is still here: the caller sends it.
fn clear(e: &Env, name: String, held: Held) {
    let records = e.storage().persistent();
    records.remove(&DataKey::BookName(name.clone()));
    records.remove(&DataKey::BookNameOf(held.holder.clone()));
    write_place(e, held.place, None);
    let mut counts = counts(e);
    counts.names -= 1;
    keep_counts(e, &counts);
    Freed {
        name,
        holder: held.holder,
    }
    .publish(e);
}

/// If `name` is in the book, takes it out and answers who gets its deposit back, or refuses while it is not free.
fn clear_if_free(e: &Env, name: Option<String>, refusal: Error) -> Result<Option<Address>, Error> {
    let Some(name) = name else { return Ok(None) };
    let Some(held) = find(e, &name) else {
        return Ok(None);
    };
    if !is_free(e, &held) {
        return Err(refusal);
    }
    let holder = held.holder.clone();
    clear(e, name, held);
    Ok(Some(holder))
}

// ---- The list of the latest: pages of places, each page of one length from its first write ----
//
// The network lets a change write only the records that its trial run named, and
// no more bytes than the trial run wrote. While a person reads their wallet's
// window after the trial run, others take names too, and each moves the counter
// of places. With a record for each place, any one of them would stop this
// person's claim. On one page there is room for all of them.
//
// When the page gets full in just that time, the claim needs the next page,
// which its trial run did not name: with one other claim that is 1 time in 40.
// The network then turns the claim down whole, with no number, and a second press works.

/// A place's page, and the byte on it where the place starts. Each has room for the longest name.
fn spot(place: u32) -> (DataKey, u32) {
    let before = place - 1;
    (
        DataKey::BookPage(before / PLACES_ON_PAGE),
        before % PLACES_ON_PAGE * LONGEST_NAME as u32,
    )
}

/// Writes a name into its place, or empties the place. Zeros fill up a shorter name, and an empty place holds only zeros.
fn write_place(e: &Env, place: u32, name: Option<&String>) {
    let mut letters = [0_u8; LONGEST_NAME];
    if let Some(name) = name {
        name.copy_into_slice(&mut letters[..name.len() as usize]);
    }
    let (key, start) = spot(place);
    let records = e.storage().persistent();
    let mut page: Bytes = records.get(&key).unwrap_or_else(|| empty_page(e));
    page.copy_from_slice(start, &letters);
    records.set(&key, &page);
}

fn empty_page(e: &Env) -> Bytes {
    Bytes::from_array(e, &[0; PLACES_ON_PAGE as usize * LONGEST_NAME])
}

/// The name at a place, or nothing where it was given back.
fn name_at(e: &Env, place: u32) -> Option<String> {
    let (key, start) = spot(place);
    let page: Bytes = e.storage().persistent().get(&key)?;
    let mut letters = [0_u8; LONGEST_NAME];
    page.slice(start..start + LONGEST_NAME as u32)
        .copy_into_slice(&mut letters);
    let length = letters.iter().take_while(|&&letter| letter != 0).count();
    (length > 0).then(|| String::from_bytes(e, &letters[..length]))
}

// ---- Deposits ----

/// Sends one deposit back. If the money's contract refuses, it waits here for `collect`: a wallet
/// that cannot be paid, by accident or on purpose, must not keep its old name from others.
fn send_back(e: &Env, holder: Address) {
    let rules = rules(e);
    let sent = TokenClient::new(e, &rules.money_contract).try_transfer(
        &e.current_contract_address(),
        &holder,
        &rules.deposit,
    );
    if matches!(sent, Ok(Ok(()))) {
        return;
    }
    let waiting = waiting_for(e, &holder) + rules.deposit;
    keep_record(
        e,
        &DataKey::BookWaiting(holder.clone()),
        &waiting,
        WAITING_TOP_UP_BELOW,
        WAITING_KEEP,
    );
    let mut counts = counts(e);
    counts.waiting += rules.deposit;
    keep_counts(e, &counts);
    DepositWaits {
        wallet: holder,
        amount: rules.deposit,
    }
    .publish(e);
}

fn waiting_for(e: &Env, wallet: &Address) -> i128 {
    e.storage()
        .persistent()
        .get(&DataKey::BookWaiting(wallet.clone()))
        .unwrap_or(0)
}

// ---- Storage ----

fn rules(e: &Env) -> Rules {
    e.storage().instance().get(&DataKey::BookRules).unwrap()
}

fn counts(e: &Env) -> Counts {
    e.storage()
        .instance()
        .get(&DataKey::BookCounts)
        .unwrap_or_default()
}

fn keep_counts(e: &Env, counts: &Counts) {
    e.storage().instance().set(&DataKey::BookCounts, counts);
}

/// Writes a record. When it has `below` ledgers or fewer left to live, it gets `life`.
fn keep_record<V: IntoVal<Env, Val>>(e: &Env, key: &DataKey, value: &V, below: u32, life: u32) {
    e.storage().persistent().set(key, value);
    e.storage().persistent().extend_ttl(key, below, life);
}

fn keep_contract_alive(e: &Env) {
    e.storage()
        .instance()
        .extend_ttl(CONTRACT_TOP_UP_BELOW, CONTRACT_KEEP);
}

fn entry_of(e: &Env, name: String, held: Held) -> Entry {
    Entry {
        name,
        place: held.place,
        ends_at: held.ends_at,
        free_at: free_at(&held),
        running: is_running(e, &held),
        free: is_free(e, &held),
        holder: held.holder,
    }
}
