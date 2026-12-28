# Check a delay

## Steps

1. Resolve the order for the current customer.
2. If Order Service returns choices, ask the customer to select one.
3. Check the latest fulfillment state and delay.
4. Report the delay in minutes or say the order is on time.

## Exceptions

- For a delivered or cancelled order, report that final state.
- Only mention causes and arrival estimates supplied by Order Service.
