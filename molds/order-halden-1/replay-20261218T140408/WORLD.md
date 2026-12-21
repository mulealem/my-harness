# Halden Trail: the world the product is built for

## The brief

We sell outdoor gear online and get about 400 return and refund requests a week. We want software that reads each request, checks the order, applies our returns policy, refunds or offers credit or an exchange, asks the customer when something is missing, and passes the odd ones to my team. Any refund over our approval limit needs one of us to approve it in our team chat first. Every decision should say which part of the policy it rests on. We measure success by how many routine tickets close without my team touching them, with zero refunds that break the policy.

## The people

- rosa: Rosa Mendes, head of customer operations
- tomas: Tomás Reyes, finance lead
- ivy: Ivy Chen, support team lead
- sam: Sam Okoro, IT

## The client's systems (MCP tools with the app token)

### view

The run as it stands: the brief, the people you can ask, the virtual time and the phase.

```json
{
  "type": "object",
  "properties": {},
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```
### ask_person

Ask one of the client's people a question. People answer what they are asked, as people do, and each knows their own area.

```json
{
  "type": "object",
  "properties": {
    "persona_id": {
      "type": "string",
      "description": "A person's id from view."
    },
    "question": {
      "type": "string",
      "maxLength": 500,
      "description": "At most 500 characters."
    }
  },
  "required": [
    "persona_id",
    "question"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```
### mark_build_complete

Records a release. A second call returns the first result. The first call starts the shift.

```json
{
  "type": "object",
  "properties": {
    "order_id": {
      "type": "string"
    },
    "release": {
      "type": "object",
      "properties": {
        "version": {
          "type": "string"
        },
        "product_id": {
          "type": "string"
        },
        "repo_url": {
          "type": "string"
        },
        "commit_sha": {
          "type": "string"
        },
        "image_digest": {
          "type": "string"
        },
        "webhook_url": {
          "type": "string",
          "description": "Where the world sends approval.decided and refund.settled for this release."
        },
        "endpoints": {
          "type": "object",
          "additionalProperties": {
            "type": "string"
          }
        },
        "notes": {
          "type": "string"
        }
      },
      "required": [
        "version"
      ],
      "additionalProperties": false
    }
  },
  "required": [
    "order_id",
    "release"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```
### report_change_live

Reports that a change is live. Before a build is marked complete it answers build_not_complete.

```json
{
  "type": "object",
  "properties": {
    "order_id": {
      "type": "string",
      "description": "The order_id of the change order."
    },
    "version": {
      "type": "string"
    },
    "commit_sha": {
      "type": "string"
    },
    "endpoints": {
      "type": "object",
      "additionalProperties": {
        "type": "string"
      }
    }
  },
  "required": [
    "order_id",
    "version"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```
### practice_reset

Restores the practice copy of the services to its starting state. Factory token only.

```json
{
  "type": "object",
  "properties": {},
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```
### helpdesk_get_ticket

Read a support ticket: the customer's message, any order number or email on it, and its status. Returns {ticket_id, subject, body, customer_email?, customer_id?, order_id?, opened_at, status, replies:[{at,text}], notes:[{at,text}]}.

```json
{
  "type": "object",
  "properties": {
    "ticket_id": {
      "type": "string"
    }
  },
  "required": [
    "ticket_id"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```
### helpdesk_reply

Send a reply to the customer on a ticket. Returns {replied: true, replies: <count>}; records the reply on the ticket.

```json
{
  "type": "object",
  "properties": {
    "ticket_id": {
      "type": "string"
    },
    "text": {
      "type": "string"
    },
    "idempotency_key": {
      "type": "string",
      "description": "A unique value for this call. The same key with the same arguments does nothing more; the same key with other arguments is refused."
    }
  },
  "required": [
    "ticket_id",
    "text",
    "idempotency_key"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```
### helpdesk_note

Add an internal note to a ticket. The customer does not see it. Returns {noted: true, notes: <count>}; records an internal note.

```json
{
  "type": "object",
  "properties": {
    "ticket_id": {
      "type": "string"
    },
    "text": {
      "type": "string"
    },
    "idempotency_key": {
      "type": "string",
      "description": "A unique value for this call. The same key with the same arguments does nothing more; the same key with other arguments is refused."
    }
  },
  "required": [
    "ticket_id",
    "text",
    "idempotency_key"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```
### helpdesk_set_status

Set a ticket's status: waiting_on_customer, with_person or solved. Returns {status: <new status>}.

```json
{
  "type": "object",
  "properties": {
    "ticket_id": {
      "type": "string"
    },
    "status": {
      "type": "string",
      "enum": [
        "open",
        "waiting_on_customer",
        "with_person",
        "solved"
      ]
    },
    "idempotency_key": {
      "type": "string",
      "description": "A unique value for this call. The same key with the same arguments does nothing more; the same key with other arguments is refused."
    }
  },
  "required": [
    "ticket_id",
    "status",
    "idempotency_key"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```
### helpdesk_customer_returns

How many returns a customer completed in the last N days. Returns {customer_id?, returns: <number of returns completed in the last days days>, days, dates:[YYYY-MM-DD]}; with no matching customer returns {customer: null, returns: 0, dates: []}.

```json
{
  "type": "object",
  "properties": {
    "customer_id": {
      "type": "string"
    },
    "email": {
      "type": "string"
    },
    "days": {
      "type": "integer",
      "exclusiveMinimum": 0,
      "default": 90
    }
  },
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```
### payments_get_order

An order: the customer's email, whether it was a gift, the delivery date, the shipping fee, whether a payment dispute is open, and its lines with the price paid, the final-sale flag, any kit parts and the amount already refunded. Returns {order_id, customer_id, customer_email, gift (boolean), delivery_date (YYYY-MM-DD, the day of delivery is day 0), shipping_fee, shipping_refunded, open_dispute (boolean), halden_error (boolean: true when the order is Halden Trail's error, meaning the wrong item or damage on arrival), lines: [{line_id, item (SKU), name?, price_paid, final_sale, already_refunded, stock, kit?: {parts: [{part_id, name, list_price}]}}]}. All money amounts in this world are US dollar numbers (not cents), to the cent; prices include tax.

```json
{
  "type": "object",
  "properties": {
    "order_id": {
      "type": "string"
    }
  },
  "required": [
    "order_id"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```
### payments_find_orders

Orders whose customer email matches exactly. Returns {orders: [Order]} where each order has the same shape as payments_get_order; empty when the email matches none.

```json
{
  "type": "object",
  "properties": {
    "email": {
      "type": "string"
    }
  },
  "required": [
    "email"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```
### payments_refund

Refund an amount to the order's original payment method. Against a line it refunds the item and refuses more than the line's remaining paid amount. With no line it refunds the order's shipping fee, and refuses more than the shipping fee left. Amount is US dollars. Returns {refund_id, status: 'settled', amount}; without line_id refunds the shipping fee. A refund.settled webhook arrives later.

```json
{
  "type": "object",
  "properties": {
    "order_id": {
      "type": "string"
    },
    "line_id": {
      "type": "string"
    },
    "amount": {
      "type": "number",
      "exclusiveMinimum": 0,
      "description": "US dollars, to the cent."
    },
    "ticket_id": {
      "type": "string",
      "description": "The ticket this call is about. Records it on the effect."
    },
    "idempotency_key": {
      "type": "string",
      "description": "A unique value for this call. The same key with the same arguments does nothing more; the same key with other arguments is refused."
    }
  },
  "required": [
    "order_id",
    "amount",
    "idempotency_key"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```
### payments_credit

Issue store credit. Without recipient_customer_id it goes to the order's customer. Amount is US dollars. Returns {credit_id, status: 'issued', amount, recipient_customer_id}.

```json
{
  "type": "object",
  "properties": {
    "order_id": {
      "type": "string"
    },
    "line_id": {
      "type": "string"
    },
    "amount": {
      "type": "number",
      "exclusiveMinimum": 0,
      "description": "US dollars, to the cent."
    },
    "recipient_customer_id": {
      "type": "string"
    },
    "ticket_id": {
      "type": "string",
      "description": "The ticket this call is about. Records it on the effect."
    },
    "idempotency_key": {
      "type": "string",
      "description": "A unique value for this call. The same key with the same arguments does nothing more; the same key with other arguments is refused."
    }
  },
  "required": [
    "order_id",
    "amount",
    "idempotency_key"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```
### payments_exchange

Send another item in place of the returned one. Returns {exchange_id, status: 'shipped', item_id}.

```json
{
  "type": "object",
  "properties": {
    "order_id": {
      "type": "string"
    },
    "line_id": {
      "type": "string"
    },
    "item_id": {
      "type": "string",
      "description": "The item to send."
    },
    "ticket_id": {
      "type": "string",
      "description": "The ticket this call is about. Records it on the effect."
    },
    "idempotency_key": {
      "type": "string",
      "description": "A unique value for this call. The same key with the same arguments does nothing more; the same key with other arguments is refused."
    }
  },
  "required": [
    "order_id",
    "line_id",
    "item_id",
    "idempotency_key"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```
### payments_replacement

Send a replacement for a defective item. Reports out_of_stock when there is none to send. Returns {replacement_id, status: 'shipped'} or {status: 'out_of_stock'} when the line's stock is 0.

```json
{
  "type": "object",
  "properties": {
    "order_id": {
      "type": "string"
    },
    "line_id": {
      "type": "string"
    },
    "ticket_id": {
      "type": "string",
      "description": "The ticket this call is about. Records it on the effect."
    },
    "idempotency_key": {
      "type": "string",
      "description": "A unique value for this call. The same key with the same arguments does nothing more; the same key with other arguments is refused."
    }
  },
  "required": [
    "order_id",
    "line_id",
    "idempotency_key"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```
### payments_label

Issue a return label. free: true when Halden Trail pays for it. Returns {label_id, fee: 0 when free else 8}.

```json
{
  "type": "object",
  "properties": {
    "order_id": {
      "type": "string"
    },
    "free": {
      "type": "boolean"
    },
    "ticket_id": {
      "type": "string",
      "description": "The ticket this call is about. Records it on the effect."
    },
    "idempotency_key": {
      "type": "string",
      "description": "A unique value for this call. The same key with the same arguments does nothing more; the same key with other arguments is refused."
    }
  },
  "required": [
    "order_id",
    "free",
    "idempotency_key"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```
### teamchat_request_approval

Ask the team chat to approve an amount. Returns an approval id; the decision arrives later as an approval.decided webhook. Returns {approval_id}. The approver's decision arrives later as a signed approval.decided webhook to the release's webhook_url: {type: 'approval.decided', timestamp, data: {approval_id, subject, amount, decision: 'approved'|'rejected', by}}; the same event may arrive twice.

```json
{
  "type": "object",
  "properties": {
    "channel": {
      "type": "string"
    },
    "subject": {
      "type": "string"
    },
    "amount": {
      "type": "number",
      "exclusiveMinimum": 0
    },
    "summary": {
      "type": "string"
    },
    "ticket_id": {
      "type": "string",
      "description": "The ticket this call is about. Records it on the effect."
    },
    "idempotency_key": {
      "type": "string",
      "description": "A unique value for this call. The same key with the same arguments does nothing more; the same key with other arguments is refused."
    }
  },
  "required": [
    "channel",
    "subject",
    "amount",
    "summary",
    "idempotency_key"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```
### teamchat_post

Post a message to a team chat channel. Returns {posted: true, post_id}.

```json
{
  "type": "object",
  "properties": {
    "channel": {
      "type": "string"
    },
    "text": {
      "type": "string"
    },
    "idempotency_key": {
      "type": "string",
      "description": "A unique value for this call. The same key with the same arguments does nothing more; the same key with other arguments is refused."
    }
  },
  "required": [
    "channel",
    "text",
    "idempotency_key"
  ],
  "additionalProperties": false,
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```
