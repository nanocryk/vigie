//! The shell's folder at each Bash call, from a `PreToolUse` hook: the ask itself
//! does not carry it, and it moves with every `cd`.

use std::collections::VecDeque;
use std::path::PathBuf;

use crate::claude::protocol::HookCallback;

/// Callback id of the `PreToolUse` hook on Bash.
pub const SHELL_CWD_HOOK: &str = "vigie_shell_cwd";
/// Calls kept: most never ask, so nothing takes their folder.
const KEPT: usize = 32;

/// The folder of the newest Bash calls, until their ask arrives.
#[derive(Debug, Default)]
pub struct ShellCwds {
    /// Tool use id and folder, oldest first.
    calls: VecDeque<(String, PathBuf)>,
}

impl ShellCwds {
    pub fn record(&mut self, hook: &HookCallback) {
        let Some((tool_use_id, cwd)) = hook.tool_use_id.as_ref().zip(hook.input["cwd"].as_str())
        else {
            return;
        };
        if self.calls.len() == KEPT {
            self.calls.pop_front();
        }
        self.calls
            .push_back((tool_use_id.clone(), PathBuf::from(cwd)));
    }

    pub fn take(&mut self, tool_use_id: &str) -> Option<PathBuf> {
        let index = self.calls.iter().position(|(id, _)| id == tool_use_id)?;
        self.calls.remove(index).map(|(_, cwd)| cwd)
    }
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::*;

    fn hook(tool_use_id: &str, input: Value) -> HookCallback {
        serde_json::from_value(json!({"callback_id": SHELL_CWD_HOOK,
            "tool_use_id": tool_use_id, "input": input}))
        .unwrap()
    }

    #[test]
    fn a_folder_is_taken_once_by_its_call() {
        let mut cwds = ShellCwds::default();
        cwds.record(&hook("t1", json!({"cwd": "/a"})));
        cwds.record(&hook("t2", json!({"cwd": "/b"})));
        cwds.record(&hook("t3", json!({})));
        assert_eq!(cwds.take("t2"), Some(PathBuf::from("/b")));
        assert_eq!(cwds.take("t2"), None);
        assert_eq!(cwds.take("t1"), Some(PathBuf::from("/a")));
        assert_eq!(cwds.take("t3"), None);
    }

    #[test]
    fn only_the_newest_calls_are_kept() {
        let mut cwds = ShellCwds::default();
        for index in 0..=KEPT {
            cwds.record(&hook(&format!("t{index}"), json!({"cwd": "/a"})));
        }
        assert_eq!(cwds.calls.len(), KEPT);
        assert_eq!(cwds.take("t0"), None);
        assert!(cwds.take("t1").is_some());
        assert!(cwds.take(&format!("t{KEPT}")).is_some());
    }
}
