# Check order status

## Steps

1. Find the order in the current customer's records.
2. If several orders match, display the choices and wait for a selection.
3. Read the latest status from Order Service.
4. Reply with the order number, item and current status.

## Rules

- Use an active order only when the customer refers to it.
- A past conversation cannot establish the current fulfillment state.
