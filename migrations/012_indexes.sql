CREATE INDEX IF NOT EXISTS comment_issue_cursor ON comments(issue_id,id DESC);
CREATE INDEX IF NOT EXISTS history_issue_cursor ON issue_history(issue_id,id DESC);
CREATE INDEX IF NOT EXISTS worklog_member_date ON worklogs(member_id,work_date);
CREATE INDEX IF NOT EXISTS auth_sessions_user_idx ON auth_sessions(user_id);
CREATE INDEX IF NOT EXISTS token_user_kind ON account_tokens(user_id,kind);
CREATE INDEX IF NOT EXISTS issues_parent ON issues(parent_id);
CREATE INDEX IF NOT EXISTS issues_sprint ON issues(sprint_id);
CREATE INDEX IF NOT EXISTS webhook_pending ON webhook_jobs(status,next_attempt);
