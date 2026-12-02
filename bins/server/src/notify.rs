//! Where an alert goes: every place the reader connected and left turned on —
//! Telegram chats, Discord direct messages, the browser's own notifications.
//! The watchers, the screener and the flow hand a message here and never ask
//! which.

use std::sync::Arc;

use crate::api::{short_owner, ApiResult};
use crate::discord::Discord;
use crate::push::Push;
use crate::telegram::Telegram;

pub struct Notifier {
    pub telegram: Option<Arc<Telegram>>,
    pub discord: Option<Arc<Discord>>,
    pub push: Option<Arc<Push>>,
}

impl Notifier {
    /// One when at least one way of telling is set up on this server.
    pub fn new(telegram: Option<Arc<Telegram>>, discord: Option<Arc<Discord>>, push: Option<Arc<Push>>) -> Option<Arc<Self>> {
        (telegram.is_some() || discord.is_some() || push.is_some()).then(|| Arc::new(Self { telegram, discord, push }))
    }

    /// Queue a message, written in each place's own hours, to every place this
    /// browser has turned on.
    pub async fn send_to_owner(&self, owner: &str, text: impl Fn(i32) -> String) {
        let mut told = false;
        if let Some(telegram) = &self.telegram {
            told |= telegram.send_to_owner(owner, &text).await;
        }
        if let Some(discord) = &self.discord {
            told |= discord.send_to_owner(owner, &text).await;
        }
        if let Some(push) = &self.push {
            told |= push.send_to_owner(owner, &text).await;
        }
        if !told {
            // Silence here is what makes a missing link hard to see: an alert
            // fires, nothing arrives, and no line says why.
            tracing::info!(owner = short_owner(owner), "nothing told: this browser has no place turned on to tell");
        }
    }

    /// Whether this browser connected anywhere an alert can reach.
    pub async fn linked(&self, owner: &str) -> ApiResult<bool> {
        if let Some(telegram) = &self.telegram {
            if telegram.chats(owner).await?.iter().any(|c| !c.muted) {
                return Ok(true);
            }
        }
        if let Some(discord) = &self.discord {
            if discord.users(owner).await?.iter().any(|u| !u.muted) {
                return Ok(true);
            }
        }
        if let Some(push) = &self.push {
            if push.devices(owner).await?.iter().any(|d| !d.muted) {
                return Ok(true);
            }
        }
        Ok(false)
    }
}

/// What became of one message, for the status page's counts.
#[derive(Clone, Copy)]
pub enum Outcome {
    Sent,
    Failed,
    /// The place no longer exists (a push subscription the browser dropped).
    Expired,
}

/// Count one message on `channel` for today, UTC. A count that cannot be
/// written is only logged: it never holds up the next message.
pub async fn count(pool: &deadpool_postgres::Pool, channel: &str, outcome: Outcome) {
    let day = tradoor_store::now_ms().div_euclid(86_400_000) * 86_400_000;
    let column = match outcome {
        Outcome::Sent => "sent",
        Outcome::Failed => "failed",
        Outcome::Expired => "expired",
    };
    let sql = format!("INSERT INTO notify_sent (channel, day, {column}) VALUES ($1, $2, 1) ON CONFLICT (channel, day) DO UPDATE SET {column} = notify_sent.{column} + 1");
    let result = async {
        let client = pool.get().await?;
        client.execute(sql.as_str(), &[&channel, &day]).await?;
        anyhow::Ok(())
    };
    if let Err(e) = result.await {
        tracing::warn!(error = %e, channel, "counting a message sent");
    }
}
