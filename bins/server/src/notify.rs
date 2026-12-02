//! Where an alert goes: every place the reader connected and left turned on —
//! Telegram chats, Discord direct messages. The watchers, the screener and the
//! flow hand a message here and never ask which.

use std::sync::Arc;

use crate::api::{short_owner, ApiResult};
use crate::discord::Discord;
use crate::telegram::Telegram;

pub struct Notifier {
    pub telegram: Option<Arc<Telegram>>,
    pub discord: Option<Arc<Discord>>,
}

impl Notifier {
    /// One when at least one way of telling is set up on this server.
    pub fn new(telegram: Option<Arc<Telegram>>, discord: Option<Arc<Discord>>) -> Option<Arc<Self>> {
        (telegram.is_some() || discord.is_some()).then(|| Arc::new(Self { telegram, discord }))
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
        Ok(false)
    }
}
