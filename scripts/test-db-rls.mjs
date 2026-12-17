import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import ws from "ws";

function loadEnv(filePath) {
  try {
    const raw = readFileSync(filePath, "utf8");
    for (const line of raw.split("\n")) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && !process.env[m[1]]) {
        process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, "");
      }
    }
  } catch {
    // Ignore missing file
  }
}

loadEnv(join(process.cwd(), ".env.test.local"));
loadEnv(join(process.cwd(), ".env.local"));

const url = (
  process.env.TEST_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
)?.trim();
const pubKey = (
  process.env.TEST_SUPABASE_PUBLISHABLE_KEY ||
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
)?.trim();
const secretKey = (
  process.env.TEST_SUPABASE_SECRET_KEY || process.env.SUPABASE_SECRET_KEY
)?.trim();

if (!url || !pubKey || !secretKey) {
  console.error(
    "Missing TEST_SUPABASE_URL/NEXT_PUBLIC_SUPABASE_URL, PUBLISHABLE_KEY, or SUPABASE_SECRET_KEY."
  );
  process.exit(1);
}

const admin = createClient(url, secretKey, {
  auth: { persistSession: false, autoRefreshToken: false },
  realtime: { transport: ws },
});

function dateInUtc(deltaDays = 0) {
  const dt = new Date(Date.now() + deltaDays * 86_400_000);
  return dt.toISOString().slice(0, 10);
}

async function createAuthedClient(email, password) {
  const { data: created, error: createErr } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { timezone: "UTC" },
  });
  if (createErr || !created.user) {
    throw new Error(`createUser failed: ${createErr?.message}`);
  }

  const client = createClient(url, pubKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    realtime: { transport: ws },
  });
  const { error: signInErr } = await client.auth.signInWithPassword({
    email,
    password,
  });
  if (signInErr) {
    throw new Error(`signIn failed: ${signInErr.message}`);
  }
  return { user: created.user, client };
}

async function runTests() {
  const stamp = Date.now();
  const u1 = await createAuthedClient(
    `rb.rls.a.${stamp}@example.com`,
    "TestPass123!"
  );
  const u2 = await createAuthedClient(
    `rb.rls.b.${stamp}@example.com`,
    "TestPass123!"
  );

  try {
    const today = dateInUtc(0);
    const yesterday = dateInUtc(-1);
    const sevenDaysAgo = dateInUtc(-7);
    const eightDaysAgo = dateInUtc(-8);

    console.log("1. Creating rule for User A via trusted service_role RPC...");
    const { data: createdRuleRes, error: ruleErr } = await admin.rpc(
      "create_rule_with_version",
      {
        p_user_id: u1.user.id,
        p_title: "Walk 10 minutes",
        p_difficulty: 3,
        p_timezone: "UTC",
      }
    );
    assert.ifError(ruleErr);
    const ruleId = createdRuleRes.rule.id;

    console.log("2. Verifying direct browser writes & RPCs FAIL for User A...");
    const badRuleInsert = await u1.client
      .from("rules")
      .insert({ title: "Spoof", difficulty: 1 });
    assert.ok(badRuleInsert.error, "Direct rules insert must fail");

    const badCheckinInsert = await u1.client.from("checkins").insert({
      rule_id: ruleId,
      checkin_date: today,
      status: "skipped",
      skip_verdict: "approved",
    });
    assert.ok(badCheckinInsert.error, "Direct checkins insert must fail");

    const badRewardsWrite = await u1.client
      .from("user_rewards")
      .upsert({ user_id: u1.user.id, relief_tokens: 3 });
    assert.ok(badRewardsWrite.error, "Direct user_rewards write must fail");

    const badOwedWrite = await u1.client
      .from("owed_rules")
      .insert({
        source_rule_id: ruleId,
        checkin_id: ruleId,
        difficulty: 3,
        status: "dismissed",
      });
    assert.ok(badOwedWrite.error, "Direct owed_rules write must fail");

    const badRpcSkip = await u1.client.rpc("record_skip_checkin", {
      p_user_id: u1.user.id,
      p_rule_id: ruleId,
      p_checkin_date: today,
      p_status: "skipped",
    });
    assert.ok(badRpcSkip.error, "Direct RPC record_skip_checkin must fail");

    const badRpcToken = await u1.client.rpc("use_relief_token", {
      p_user_id: u1.user.id,
      p_owed_rule_id: ruleId,
    });
    assert.ok(badRpcToken.error, "Direct RPC use_relief_token must fail");

    console.log("3. Verifying cross-user RLS SELECT isolation...");
    const { data: u2Rules } = await u2.client.from("rules").select("*");
    assert.equal(u2Rules.length, 0, "User B must see 0 rules of User A");

    const crossOwnershipErr = await admin.rpc("record_checkin", {
      p_user_id: u2.user.id,
      p_rule_id: ruleId,
      p_checkin_date: today,
      p_status: "done",
      p_timezone: "UTC",
    });
    assert.ok(
      crossOwnershipErr.error,
      "User B cannot check in on User A's rule even via RPC"
    );

    console.log("4. Verifying missed -> done -> missed reopens WITHOUT duplicates...");
    const missRes = await admin.rpc("record_checkin", {
      p_user_id: u1.user.id,
      p_rule_id: ruleId,
      p_checkin_date: today,
      p_status: "missed",
      p_timezone: "UTC",
    });
    assert.ifError(missRes.error);
    const checkinId = missRes.data.checkin.id;

    let { data: owedRows } = await admin
      .from("owed_rules")
      .select("*")
      .eq("checkin_id", checkinId);
    assert.equal(owedRows.length, 1);
    assert.equal(owedRows[0].status, "open");
    const originalOwedId = owedRows[0].id;

    const doneRes = await admin.rpc("record_checkin", {
      p_user_id: u1.user.id,
      p_rule_id: ruleId,
      p_checkin_date: today,
      p_status: "done",
      p_timezone: "UTC",
    });
    assert.ifError(doneRes.error);

    ({ data: owedRows } = await admin
      .from("owed_rules")
      .select("*")
      .eq("checkin_id", checkinId));
    assert.equal(owedRows.length, 1, "Owed rule is never hard-deleted");
    assert.equal(owedRows[0].status, "dismissed");
    assert.equal(owedRows[0].dismiss_source, "corrected_done");

    const missAgain = await admin.rpc("record_checkin", {
      p_user_id: u1.user.id,
      p_rule_id: ruleId,
      p_checkin_date: today,
      p_status: "missed",
      p_timezone: "UTC",
    });
    assert.ifError(missAgain.error);

    ({ data: owedRows } = await admin
      .from("owed_rules")
      .select("*")
      .eq("checkin_id", checkinId));
    assert.equal(owedRows.length, 1, "Must reopen without duplicate");
    assert.equal(owedRows[0].id, originalOwedId);
    assert.equal(owedRows[0].status, "open");

    console.log("5. Verifying approved skip -> missed reopens (skip_approved)...");
    const skipRes = await admin.rpc("record_skip_checkin", {
      p_user_id: u1.user.id,
      p_rule_id: ruleId,
      p_checkin_date: today,
      p_status: "skipped",
      p_skip_reason: "High fever",
      p_skip_verdict: "approved",
      p_timezone: "UTC",
    });
    assert.ifError(skipRes.error);

    ({ data: owedRows } = await admin
      .from("owed_rules")
      .select("*")
      .eq("checkin_id", checkinId));
    assert.equal(owedRows[0].status, "dismissed");
    assert.equal(owedRows[0].dismiss_source, "skip_approved");

    await admin.rpc("record_checkin", {
      p_user_id: u1.user.id,
      p_rule_id: ruleId,
      p_checkin_date: today,
      p_status: "missed",
      p_timezone: "UTC",
    });
    ({ data: owedRows } = await admin
      .from("owed_rules")
      .select("*")
      .eq("checkin_id", checkinId));
    assert.equal(owedRows[0].status, "open", "skip_approved must reopen on miss");

    console.log("6. Verifying dismiss requires short honest reason...");
    const badDismiss = await admin.rpc("dismiss_owed_rule", {
      p_user_id: u1.user.id,
      p_owed_rule_id: originalOwedId,
      p_reason: "",
    });
    assert.ok(badDismiss.error, "Empty dismiss reason must fail");

    console.log("7. Verifying token relief + refund on done & refund on late appeal...");
    await admin
      .from("user_rewards")
      .upsert({ user_id: u1.user.id, relief_tokens: 1 });

    const tokenUseRes = await admin.rpc("use_relief_token", {
      p_user_id: u1.user.id,
      p_owed_rule_id: originalOwedId,
    });
    assert.ifError(tokenUseRes.error);
    assert.equal(tokenUseRes.data.rewards.relief_tokens, 0);
    assert.equal(tokenUseRes.data.owed_rule.status, "token_relieved");

    // Correcting token-relieved miss to done refunds token
    const refundDone = await admin.rpc("record_checkin", {
      p_user_id: u1.user.id,
      p_rule_id: ruleId,
      p_checkin_date: today,
      p_status: "done",
      p_timezone: "UTC",
    });
    assert.ifError(refundDone.error);
    assert.equal(refundDone.data.token_refunded, true);
    assert.equal(refundDone.data.rewards.relief_tokens, 1);

    // Same-day editing must NOT earn double kept rewards
    assert.equal(refundDone.data.rewards.max_kept_ever, 1);

    console.log("7b. Verifying appeal after token_relieved refunds token & after fulfilled keeps replacement rule...");
    await admin.rpc("record_checkin", {
      p_user_id: u1.user.id,
      p_rule_id: ruleId,
      p_checkin_date: today,
      p_status: "missed",
      p_timezone: "UTC",
    });
    await admin.rpc("use_relief_token", {
      p_user_id: u1.user.id,
      p_owed_rule_id: originalOwedId,
    });
    const appealRefundRes = await admin.rpc("record_skip_checkin", {
      p_user_id: u1.user.id,
      p_rule_id: ruleId,
      p_checkin_date: today,
      p_status: "skipped",
      p_skip_reason: "Sudden migraine",
      p_skip_verdict: "approved",
      p_timezone: "UTC",
    });
    assert.ifError(appealRefundRes.error);
    assert.equal(appealRefundRes.data.token_refunded, true);
    assert.equal(appealRefundRes.data.rewards.relief_tokens, 1);

    // Fulfill an owed rule on a 2nd rule, then appeal the miss -> replacement rule stays active
    const r2Res = await admin.rpc("create_rule_with_version", {
      p_user_id: u1.user.id,
      p_title: "Journal 3 lines",
      p_difficulty: 2,
      p_timezone: "UTC",
    });
    assert.ifError(r2Res.error);
    const r2Id = r2Res.data.rule.id;
    const r2Miss = await admin.rpc("record_checkin", {
      p_user_id: u1.user.id,
      p_rule_id: r2Id,
      p_checkin_date: today,
      p_status: "missed",
      p_timezone: "UTC",
    });
    const { data: r2Owed } = await admin
      .from("owed_rules")
      .select("*")
      .eq("checkin_id", r2Miss.data.checkin.id)
      .single();
    const fulfillR2 = await admin.rpc("fulfill_owed_rule", {
      p_user_id: u1.user.id,
      p_owed_rule_id: r2Owed.id,
      p_title: "Drink herbal tea",
      p_timezone: "UTC",
    });
    assert.ifError(fulfillR2.error);
    const appealAfterFulfill = await admin.rpc("record_skip_checkin", {
      p_user_id: u1.user.id,
      p_rule_id: r2Id,
      p_checkin_date: today,
      p_status: "skipped",
      p_skip_reason: "Family emergency",
      p_skip_verdict: "approved",
      p_timezone: "UTC",
    });
    assert.ifError(appealAfterFulfill.error);
    assert.equal(appealAfterFulfill.data.kept_replacement_rule, true);
    const { data: repRule } = await admin
      .from("rules")
      .select("*")
      .eq("id", fulfillR2.data.rule.id)
      .single();
    assert.equal(repRule.status, "active", "Fulfilled replacement rule must stay active");

    // Test record_checkin rejects past dates:
    const pastDoneErr = await admin.rpc("record_checkin", {
      p_user_id: u1.user.id,
      p_rule_id: ruleId,
      p_checkin_date: yesterday,
      p_status: "done",
      p_timezone: "UTC",
    });
    assert.ok(pastDoneErr.error, "Past done check-in must be rejected");

    const blankPastSkipErr = await admin.rpc("record_skip_checkin", {
      p_user_id: u1.user.id,
      p_rule_id: ruleId,
      p_checkin_date: sevenDaysAgo,
      p_status: "skipped",
      p_skip_reason: "Illness",
      p_skip_verdict: "approved",
      p_timezone: "UTC",
    });
    assert.ok(
      blankPastSkipErr.error,
      "Appealing a blank past day with no miss must be rejected"
    );

    const eightDaysErr = await admin.rpc("record_skip_checkin", {
      p_user_id: u1.user.id,
      p_rule_id: ruleId,
      p_checkin_date: eightDaysAgo,
      p_status: "skipped",
      p_skip_reason: "Illness",
      p_skip_verdict: "approved",
      p_timezone: "UTC",
    });
    assert.ok(eightDaysErr.error, "8-day old appeal must be rejected");

    console.log("8. Verifying 48h declined pending_skip expiry...");
    const seenOld = new Date(Date.now() - 49 * 3600 * 1000).toISOString();
    const pendingRes = await admin.rpc("record_skip_checkin", {
      p_user_id: u1.user.id,
      p_rule_id: ruleId,
      p_checkin_date: today,
      p_status: "pending_skip",
      p_skip_reason: "Didn't feel like it",
      p_skip_verdict: "declined",
      p_skip_reply: "Tell me more",
      p_declined_seen_at: seenOld,
      p_timezone: "UTC",
    });
    assert.ifError(pendingRes.error);

    const expireRes = await admin.rpc("expire_stale_pending_skips", {
      p_user_id: u1.user.id,
      p_timezone: "UTC",
    });
    assert.ifError(expireRes.error);
    assert.equal(expireRes.data, 1, "1 declined skip past 48h must expire to missed");

    const { data: expiredCheckin } = await admin
      .from("checkins")
      .select("*")
      .eq("id", pendingRes.data.checkin.id)
      .single();
    assert.equal(expiredCheckin.status, "missed");

    console.log("9. Verifying next-day rule edit & harmful stop...");
    const editRes = await admin.rpc("schedule_rule_change", {
      p_user_id: u1.user.id,
      p_rule_id: ruleId,
      p_action: "edit",
      p_title: "Walk 20 minutes",
      p_difficulty: 4,
      p_timezone: "UTC",
    });
    assert.ifError(editRes.error);
    assert.equal(editRes.data.effective_from, dateInUtc(1));

    const stopRes = await admin.rpc("schedule_rule_change", {
      p_user_id: u1.user.id,
      p_rule_id: ruleId,
      p_action: "harmful_stop",
      p_reason: "Hurting ankle",
      p_timezone: "UTC",
    });
    assert.ifError(stopRes.error);
    assert.equal(stopRes.data.effective_from, today);
    assert.equal(stopRes.data.dismissed_owed_count, 1);

    ({ data: owedRows } = await admin
      .from("owed_rules")
      .select("*")
      .eq("id", originalOwedId));
    assert.equal(owedRows[0].status, "dismissed");
    assert.equal(owedRows[0].dismiss_source, "safety_stop");

    console.log("10. Verifying penalty vs original rules lifecycle & RPCs...");
    assert.equal(r2Res.data.rule.rule_type, "original");
    const penRule = fulfillR2.data.rule;
    const penId = penRule.id;
    assert.equal(penRule.rule_type, "penalty");
    assert.equal(penRule.penalty_target_days, 5);
    assert.equal(penRule.penalty_review_due_date, dateInUtc(7));

    // Direct browser RPC call to review_penalty_rule must fail
    const browserPenaltyRpc = await u1.client.rpc("review_penalty_rule", {
      p_user_id: u1.user.id,
      p_rule_id: penId,
      p_action: "continue",
      p_timezone: "UTC",
    });
    assert.ok(
      browserPenaltyRpc.error,
      "Direct browser review_penalty_rule RPC must fail"
    );

    // Missing or skipping a penalty rule must never create an owed rule
    const penMiss = await admin.rpc("record_checkin", {
      p_user_id: u1.user.id,
      p_rule_id: penId,
      p_checkin_date: today,
      p_status: "missed",
      p_timezone: "UTC",
    });
    assert.ifError(penMiss.error);

    const { data: penOwedAfterMiss, error: penOwedMissErr } = await admin
      .from("owed_rules")
      .select("*")
      .eq("source_rule_id", penId);
    assert.ifError(penOwedMissErr);
    assert.equal(
      penOwedAfterMiss.length,
      0,
      "Missing a penalty rule must create 0 owed rules"
    );

    const penSkip = await admin.rpc("record_skip_checkin", {
      p_user_id: u1.user.id,
      p_rule_id: penId,
      p_checkin_date: today,
      p_status: "skipped",
      p_skip_reason: "Testing skip on penalty rule",
      p_skip_verdict: "approved",
      p_timezone: "UTC",
    });
    assert.ifError(penSkip.error);

    const { data: penOwedAfterSkip, error: penOwedSkipErr } = await admin
      .from("owed_rules")
      .select("*")
      .eq("source_rule_id", penId);
    assert.ifError(penOwedSkipErr);
    assert.equal(
      penOwedAfterSkip.length,
      0,
      "Skipping a penalty rule must create 0 owed rules"
    );

    // Normal retire on penalty rule must fail
    const penRetireErr = await admin.rpc("schedule_rule_change", {
      p_user_id: u1.user.id,
      p_rule_id: penId,
      p_action: "retire",
      p_reason: "Trying to escape",
      p_timezone: "UTC",
    });
    assert.ok(penRetireErr.error, "Cannot retire a penalty rule normally");

    // Shrink with higher difficulty must fail; valid shrink + continue succeed
    const shrinkHigherErr = await admin.rpc("review_penalty_rule", {
      p_user_id: u1.user.id,
      p_rule_id: penId,
      p_action: "shrink",
      p_new_title: "Harder version",
      p_new_difficulty: 4,
      p_timezone: "UTC",
    });
    assert.ok(
      shrinkHigherErr.error,
      "Shrinking a penalty rule cannot raise its difficulty"
    );

    const shrinkOk = await admin.rpc("review_penalty_rule", {
      p_user_id: u1.user.id,
      p_rule_id: penId,
      p_action: "shrink",
      p_new_title: "Take two sips of water",
      p_new_difficulty: 1,
      p_timezone: "UTC",
    });
    assert.ifError(shrinkOk.error);
    assert.equal(shrinkOk.data.version.title, "Take two sips of water");
    assert.equal(shrinkOk.data.version.difficulty, 1);
    assert.equal(shrinkOk.data.effective_from, dateInUtc(1));

    const continueOk = await admin.rpc("review_penalty_rule", {
      p_user_id: u1.user.id,
      p_rule_id: penId,
      p_action: "continue",
      p_timezone: "UTC",
    });
    assert.ifError(continueOk.error);
    assert.equal(continueOk.data.rule.penalty_review_due_date, dateInUtc(7));

    // Reaching target kept days marks completed, same-day undo to missed reverts to active
    await admin
      .from("rules")
      .update({ penalty_target_days: 1 })
      .eq("id", penId);

    const penCompleteRes = await admin.rpc("record_checkin", {
      p_user_id: u1.user.id,
      p_rule_id: penId,
      p_checkin_date: today,
      p_status: "done",
      p_timezone: "UTC",
    });
    assert.ifError(penCompleteRes.error);
    assert.equal(penCompleteRes.data.penalty_completed, true);
    assert.equal(penCompleteRes.data.penalty_kept_count, 1);

    const { data: completedPen } = await admin
      .from("rules")
      .select("*")
      .eq("id", penId)
      .single();
    assert.equal(completedPen.status, "completed");
    assert.equal(completedPen.is_active, false);
    assert.ok(completedPen.penalty_completed_at);

    const penUndoRes = await admin.rpc("record_checkin", {
      p_user_id: u1.user.id,
      p_rule_id: penId,
      p_checkin_date: today,
      p_status: "missed",
      p_timezone: "UTC",
    });
    assert.ifError(penUndoRes.error);
    assert.equal(penUndoRes.data.penalty_completed, false);

    const { data: revertedPen } = await admin
      .from("rules")
      .select("*")
      .eq("id", penId)
      .single();
    assert.equal(revertedPen.status, "active");
    assert.equal(revertedPen.is_active, true);
    assert.equal(revertedPen.penalty_completed_at, null);

    // Health/safety stop on a penalty rule must be allowed
    const penSafetyStop = await admin.rpc("schedule_rule_change", {
      p_user_id: u1.user.id,
      p_rule_id: penId,
      p_action: "harmful_stop",
      p_reason: "Causing dehydration headache",
      p_timezone: "UTC",
    });
    assert.ifError(penSafetyStop.error);
    assert.equal(penSafetyStop.data.rule.status, "retired");
    assert.equal(penSafetyStop.data.rule.stopped_for_safety, true);

    console.log("11. Verifying Web Push reminder tables, caps, quiet hours & RLS...");
    // Browser cannot directly write reminder_settings or call reminder RPCs
    const browserRemWrite = await u1.client.from("reminder_settings").upsert({
      user_id: u1.user.id,
      enabled: true,
    });
    assert.ok(browserRemWrite.error, "Direct browser reminder_settings write must fail");

    const browserRemRpc = await u1.client.rpc("upsert_reminder_settings", {
      p_user_id: u1.user.id,
      p_enabled: true,
      p_tone: "challenge",
      p_show_rule_on_lock_screen: false,
      p_quiet_hours_enabled: false,
      p_quiet_start: "22:00",
      p_quiet_end: "07:00",
      p_timezone: "UTC",
    });
    assert.ok(browserRemRpc.error, "Direct browser upsert_reminder_settings RPC must fail");

    // Configure User A reminder settings, push subscription, and active rule reminder
    const remSettingsOk = await admin.rpc("upsert_reminder_settings", {
      p_user_id: u1.user.id,
      p_enabled: true,
      p_tone: "challenge",
      p_show_rule_on_lock_screen: false,
      p_quiet_hours_enabled: true,
      p_quiet_start: "22:00",
      p_quiet_end: "07:00",
      p_timezone: "UTC",
    });
    assert.ifError(remSettingsOk.error);

    // User B cannot see User A's reminder_settings
    const u2ReadRem = await u2.client
      .from("reminder_settings")
      .select("*")
      .eq("user_id", u1.user.id);
    assert.equal((u2ReadRem.data ?? []).length, 0);

    const subSave = await admin.rpc("save_push_subscription", {
      p_user_id: u1.user.id,
      p_endpoint: `https://push.example.invalid/u1-${stamp}`,
      p_p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8p8REfX0=",
      p_auth: "tBHItJI5svbpez7KI4CCXg==",
      p_user_agent: "RuleBookTest/1.0",
    });
    assert.ifError(subSave.error);

    // Create 4 fresh active rules to verify due-window, quiet hours, checked-in skip, and caps
    const remRules = [];
    for (let i = 0; i < 4; i += 1) {
      const createdR = await admin.rpc("create_rule_with_version", {
        p_user_id: u1.user.id,
        p_title: `Quiet notebook task ${i + 1}`,
        p_difficulty: 2,
        p_timezone: "UTC",
      });
      assert.ifError(createdR.error);
      const setRem = await admin.rpc("set_rule_reminder", {
        p_user_id: u1.user.id,
        p_rule_id: createdR.data.rule.id,
        p_enabled: true,
        p_reminder_time: "20:00",
        p_timezone: "UTC",
      });
      assert.ifError(setRem.error);
      remRules.push(createdR.data.rule.id);
    }

    // Cannot enable reminder on a paused/retired/completed rule
    const retiredRemErr = await admin.rpc("set_rule_reminder", {
      p_user_id: u1.user.id,
      p_rule_id: penId,
      p_enabled: true,
      p_reminder_time: "20:00",
      p_timezone: "UTC",
    });
    assert.ok(retiredRemErr.error, "Retired/completed rules cannot enable reminders");

    // Check due candidates at 23:10 UTC (inside quiet hours 22:00..07:00) -> 0 for u1
    const quietNow = `${today}T23:10:00Z`;
    const quietCand = await admin.rpc("get_due_reminder_candidates", {
      p_now: quietNow,
    });
    assert.ifError(quietCand.error);
    const u1QuietBatch = (quietCand.data || []).find((b) => b.user_id === u1.user.id);
    assert.equal(u1QuietBatch, undefined, "Quiet hours must suppress reminders");

    // Check due candidates at 20:05 UTC -> returns u1 with 4 due rules
    const dueNow = `${today}T20:05:00Z`;
    const dueCand = await admin.rpc("get_due_reminder_candidates", {
      p_now: dueNow,
    });
    assert.ifError(dueCand.error);
    const u1Batch = (dueCand.data || []).find((b) => b.user_id === u1.user.id);
    assert.ok(u1Batch, "Should find due batch at 20:05 UTC");
    assert.equal(u1Batch.due_rules.length, 4);

    // Reject reminder message >= 60 chars
    const longMsgErr = await admin.rpc("claim_reminder_delivery", {
      p_user_id: u1.user.id,
      p_delivery_date: today,
      p_rule_ids: [remRules[0]],
      p_tone: "gentle",
      p_message_key: "too_long",
      p_message_text: "A".repeat(60),
    });
    assert.ok(longMsgErr.error, "Message >= 60 characters must be rejected");

    // Claim #1 for rule 0 -> succeeds; repeating rule 0 same day must fail
    const claim1 = await admin.rpc("claim_reminder_delivery", {
      p_user_id: u1.user.id,
      p_delivery_date: today,
      p_rule_ids: [remRules[0]],
      p_tone: "gentle",
      p_message_key: "g_small_step",
      p_message_text: "One small step is enough to start.",
    });
    assert.ifError(claim1.error);

    const dupRuleErr = await admin.rpc("claim_reminder_delivery", {
      p_user_id: u1.user.id,
      p_delivery_date: today,
      p_rule_ids: [remRules[0]],
      p_tone: "gentle",
      p_message_key: "g_chose_reason",
      p_message_text: "You chose this for a reason. Ready?",
    });
    assert.ok(dupRuleErr.error, "Rule cannot be reminded twice on the same day");

    // Claim #2 and #3 for rules 1 and 2; 4th claim for rule 3 must fail (3/day cap)
    const claim2 = await admin.rpc("claim_reminder_delivery", {
      p_user_id: u1.user.id,
      p_delivery_date: today,
      p_rule_ids: [remRules[1]],
      p_tone: "gentle",
      p_message_key: "g_chose_reason",
      p_message_text: "You chose this for a reason. Ready?",
    });
    assert.ifError(claim2.error);

    const claim3 = await admin.rpc("claim_reminder_delivery", {
      p_user_id: u1.user.id,
      p_delivery_date: today,
      p_rule_ids: [remRules[2]],
      p_tone: "gentle",
      p_message_key: "g_two_quiet_min",
      p_message_text: "Two quiet minutes is a real start.",
    });
    assert.ifError(claim3.error);

    const cap4Err = await admin.rpc("claim_reminder_delivery", {
      p_user_id: u1.user.id,
      p_delivery_date: today,
      p_rule_ids: [remRules[3]],
      p_tone: "gentle",
      p_message_key: "g_choice_for_you",
      p_message_text: "This is a choice you made for you.",
    });
    assert.ok(cap4Err.error, "4th notification on same day must be rejected");

    console.log("ALL DATABASE & RLS TESTS PASSED!");
  } finally {
    await admin.auth.admin.deleteUser(u1.user.id);
    await admin.auth.admin.deleteUser(u2.user.id);
  }
}

runTests().catch((err) => {
  console.error("DB/RLS test failed:", err);
  process.exit(1);
});
