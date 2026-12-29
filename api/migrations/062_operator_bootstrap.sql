-- 061 and this safeguard are applied within one migration transaction.
-- Never resolve ambiguous legacy ownership using a random UUID. A sole
-- active operator, explicit grants and a recorded creation remain intact.
UPDATE control.operators AS o
SET account_manager = false
WHERE o.enabled AND o.account_manager AND o.revision = 1
  AND (SELECT count(*) FROM control.operators WHERE enabled) > 1
  AND (SELECT count(*) FROM control.operators WHERE enabled AND account_manager) = 1
  AND NOT EXISTS (
    SELECT 1 FROM control.changes WHERE operator_id = o.id AND action = 'operator.created'
  );
