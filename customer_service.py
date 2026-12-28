"""Registered customer data for this local demo. Kept separate from learned preferences."""
from typing import Literal, get_args

Customer = Literal["maya", "arjun"]

# Entirely fictional. IDs are unique within one browser's demo.
_DEMO = {
    "maya": ("C001", "Maya Rao", "maya.rao@example.com", "+91 00000 00001",
             "12 Demo Avenue, Bengaluru", "8 Sample Park, Bengaluru", "Gold", "Active"),
    "arjun": ("C002", "Arjun Mehta", "arjun.mehta@example.com", "+91 00000 00002",
              "26 Example Road, Pune", "4 Demo Plaza, Pune", "Silver", "Active"),
}
_FIELDS = """customer_id, registered_name, email, phone, home_address, work_address,
             membership_tier, account_status"""


def provision(db, token):
    """Provision both demo accounts, even if the user has only opened one chat."""
    with db.cursor() as cur:
        cur.executemany(
            "INSERT INTO customers (owner, " + _FIELDS + ") "
            "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s) ON CONFLICT (owner) DO NOTHING",
            [(f"{token}:{name}", *_DEMO[name]) for name in get_args(Customer)],
        )


def find(db, owner):
    """The worker supplies the authenticated scope. No model-supplied identifier."""
    return db.execute("SELECT " + _FIELDS + " FROM customers WHERE owner=%s", (owner,)).fetchone()


def directory(db, owners):
    """Read-only projection for the inspector. Omit private browser identifiers."""
    return db.execute("SELECT split_part(owner, ':', 2) AS customer, " + _FIELDS +
                      " FROM customers WHERE owner = ANY(%s) ORDER BY customer_id",
                      (list(owners),)).fetchall()
