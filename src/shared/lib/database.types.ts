// Hand-written to match supabase/migrations. Replace with `supabase gen types typescript` once the CLI is linked.

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type CategoryKind = 'expense' | 'income'
export type AccountKind = 'cash' | 'bank' | 'wallet' | 'credit_card'
export type TransactionKind =
  | 'expense'
  | 'income'
  | 'shared_payment'
  | 'settlement_out'
  | 'settlement_in'
  | 'adjustment_in'
  | 'adjustment_out'
  | 'opening_in'
  | 'savings_out'
  | 'savings_in'
export type RowStatus = 'posted' | 'voided'
/** Transactions also have 'scheduled': a later installment of a card plan, waiting to be confirmed (migration 20261226000000). */
export type TransactionStatus = RowStatus | 'scheduled'
/** 'casa' is the old name of 'hogar': the database no longer stores it, but old data and caches may still carry it. */
export type GroupKind = 'casa' | 'hogar' | 'viaje' | 'pareja' | 'amigos'
export type GroupRole = 'owner' | 'member'
export type SplitMethod = 'equal' | 'percent'

export interface Database {
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string
          display_name: string | null
          avatar_url: string | null
          base_currency: string
          goals: string[]
          onboarding_completed_at: string | null
          /** Added by the proposed migration 20261028000000; absent until it is applied. */
          secondary_currency?: string | null
          notifications_opt_in?: boolean | null
          /** Migration 20261206000000: whether the guided tour was completed or skipped (null = not seen). */
          guide_status?: 'completed' | 'skipped' | null
          /** Migration 20261225000000: account new movements start on. Read-only for the client; written through set_default_account. */
          default_account_id?: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id: string
          display_name?: string | null
          avatar_url?: string | null
          base_currency?: string
          goals?: string[]
          onboarding_completed_at?: string | null
        }
        Update: {
          display_name?: string | null
          avatar_url?: string | null
          goals?: string[]
          onboarding_completed_at?: string | null
          secondary_currency?: string | null
          notifications_opt_in?: boolean | null
        }
        Relationships: []
      }
      category_templates: {
        Row: {
          slug: string
          kind: CategoryKind
          name: string
          icon: string
          color: string
          sort_order: number
        }
        Insert: never
        Update: never
        Relationships: []
      }
      categories: {
        Row: {
          id: string
          owner_id: string
          kind: CategoryKind
          name: string
          icon: string
          color: string
          archived_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          kind: CategoryKind
          name: string
          icon: string
          color: string
        }
        Update: {
          name?: string
          icon?: string
          color?: string
          archived_at?: string | null
        }
        Relationships: []
      }
      accounts: {
        Row: {
          id: string
          owner_id: string
          name: string
          kind: AccountKind
          currency: string
          opening_balance: number
          archived_at: string | null
          /** Card settings (migration 20261030000000); absent until it is applied. */
          credit_limit?: number | null
          closing_day?: number | null
          due_day?: number | null
          /** Alias and CBU / CVU to receive transfers (migration 20261110000000); absent until it is applied. */
          transfer_alias?: string | null
          transfer_cbu?: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          name: string
          kind: AccountKind
          opening_balance?: number
          credit_limit?: number | null
          closing_day?: number | null
          due_day?: number | null
        }
        Update: {
          name?: string
          kind?: AccountKind
          opening_balance?: number
          archived_at?: string | null
          credit_limit?: number | null
          closing_day?: number | null
          due_day?: number | null
          transfer_alias?: string | null
          transfer_cbu?: string | null
        }
        Relationships: []
      }
      transactions: {
        Row: {
          id: string
          owner_id: string
          /** null only for an expense paid straight from savings (funding = 'savings'; migration 20261214000000). */
          account_id: string | null
          category_id: string | null
          kind: TransactionKind
          amount: number
          occurred_on: string
          note: string | null
          status: TransactionStatus
          voided_at: string | null
          shared_expense_id: string | null
          settlement_id: string | null
          /** Payer's outgoing money of a payment notice, until it is linked to its settlement (migration 20261122000000). */
          payment_report_id?: string | null
          /** Expense with a person without an account that this payment belongs to (migration 20261115000000). */
          guest_expense_id?: string | null
          /** Payment with a person without an account that moved this account (same migration). */
          guest_settlement_id?: string | null
          /** Statement a card charge belongs to and installment data (migration 20261030000000). */
          statement_closing_on?: string | null
          installment_plan_id?: string | null
          installment_number?: number | null
          installments_total?: number | null
          /** Amount originally registered for a plan installment, kept when the person corrects it while confirming (migration 20261226000000). */
          planned_amount?: number | null
          /** Personal trip this expense belongs to (migration 20261109000000). */
          trip_id?: string | null
          /** Amount as typed when loaded in a foreign currency; `amount` holds the ARS equivalent (migration 20261121000000). */
          original_amount?: number | null
          /** Currency of `original_amount` (MVP: USD only). */
          original_currency?: string | null
          /** ARS per unit of `original_currency` used to convert `original_amount` into `amount`. */
          fx_rate?: number | null
          /** Category of the expense inside its trip: a predefined key or a custom category id (migration 20261214000000). */
          trip_category?: string | null
          /** Value in the trip's currency and the rate used, fixed when the expense was registered. */
          trip_amount?: number | null
          trip_fx_rate?: number | null
          /** Booking this expense is a payment of. */
          booking_id?: string | null
          /** 'savings' when it was paid from savings (its withdrawal is `ahorro_entry_id`). */
          funding?: 'savings' | null
          ahorro_entry_id?: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          account_id: string
          category_id: string
          kind: 'expense' | 'income'
          trip_category?: string | null
          booking_id?: string | null
          amount: number
          occurred_on?: string
          note?: string | null
          trip_id?: string | null
          original_amount?: number | null
          original_currency?: string | null
          fx_rate?: number | null
        }
        Update: {
          account_id?: string
          category_id?: string
          amount?: number
          occurred_on?: string
          note?: string | null
          status?: TransactionStatus
          trip_id?: string | null
          trip_category?: string | null
          booking_id?: string | null
          original_amount?: number | null
          original_currency?: string | null
          fx_rate?: number | null
        }
        Relationships: []
      }
      trips: {
        Row: {
          id: string
          owner_id: string
          name: string
          starts_on: string
          ends_on: string
          /** null = no budget (migration 20261214000000). */
          budget: number | null
          icon?: string | null
          destination?: string | null
          currency?: 'ARS' | 'USD'
          fund_source?: 'balance' | 'savings' | 'external' | null
          fund_account_id?: string | null
          fund_ahorro_currency?: 'ARS' | 'USD' | null
          archived_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          name: string
          starts_on: string
          ends_on: string
          budget?: number | null
          destination?: string | null
          currency?: 'ARS' | 'USD'
          fund_source?: 'balance' | 'savings' | 'external' | null
          fund_account_id?: string | null
          fund_ahorro_currency?: 'ARS' | 'USD' | null
        }
        Update: {
          name?: string
          icon?: string | null
          starts_on?: string
          ends_on?: string
          budget?: number | null
          destination?: string | null
          currency?: 'ARS' | 'USD'
          fund_source?: 'balance' | 'savings' | 'external' | null
          fund_account_id?: string | null
          fund_ahorro_currency?: 'ARS' | 'USD' | null
          archived_at?: string | null
        }
        Relationships: []
      }
      notice_reads: {
        Row: { user_id: string; key: string; read_at: string; dismissed_at: string | null }
        Insert: never
        Update: never
        Relationships: []
      }
      subscription_increase_notices: {
        Row: {
          owner_id: string
          event_key: string
          subscription_id: string
          status: 'open' | 'kept' | 'reminder_set'
          remind_on: string | null
          created_at: string
          updated_at: string
        }
        Insert: never
        Update: never
        Relationships: []
      }
      ahorro_entries: {
        Row: {
          id: string
          owner_id: string
          currency: 'ARS' | 'USD'
          kind: 'opening' | 'deposit' | 'withdrawal'
          amount: number
          occurred_on: string
          note: string | null
          account_id: string | null
          status: 'posted' | 'voided'
          voided_at: string | null
          created_at: string
        }
        Insert: never
        Update: never
        Relationships: []
      }
      payment_reports: {
        Row: {
          id: string
          group_id: string
          from_user: string
          to_user: string
          amount: number
          status: 'reported' | 'confirmed' | 'rejected' | 'cancelled'
          settlement_id: string | null
          reported_at: string
          resolved_at: string | null
        }
        Insert: never
        Update: never
        Relationships: []
      }
      notifications: {
        Row: {
          id: string
          user_id: string
          kind:
            | 'debt_reminder'
            | 'payment_reported'
            | 'payment_confirmed'
            | 'payment_rejected'
            | 'join_request'
            | 'join_approved'
            | 'join_rejected'
            | 'group_invitation'
            | 'invitation_accepted'
            | 'recurring_due'
            | 'group_archived'
            | 'expense_added'
            | 'member_left'
          group_id: string
          group_name: string
          actor_id: string
          actor_name: string
          /** Null for the group notices (join requests), which carry no amount. */
          amount: number | null
          report_id: string | null
          request_id: string | null
          invitation_id: string | null
          occurrence_id: string | null
          subject: string | null
          group_kind?: string | null
          transfer_label: string | null
          transfer_alias: string | null
          transfer_cbu: string | null
          created_at: string
          read_at: string | null
        }
        Insert: never
        Update: { read_at?: string | null }
        Relationships: []
      }
      group_guests: {
        Row: {
          id: string
          group_id: string
          name: string
          alias: string
          created_by: string
          created_at: string
          removed_at: string | null
          linked_user_id: string | null
          linked_at: string | null
        }
        Insert: never
        Update: never
        Relationships: []
      }
      group_guest_expenses: {
        Row: {
          id: string
          group_id: string
          description: string
          amount: number
          template_slug: string | null
          method_label: string
          occurred_on: string
          status: 'posted' | 'voided'
          voided_at: string | null
          created_by: string
          created_at: string
        }
        Insert: never
        Update: never
        Relationships: []
      }
      group_guest_expense_parts: {
        Row: {
          expense_id: string
          group_id: string
          person_id: string
          role: 'payer' | 'share'
          amount: number
          reported_amount: number
        }
        Insert: never
        Update: never
        Relationships: []
      }
      group_guest_settlements: {
        Row: {
          id: string
          group_id: string
          from_person: string
          to_person: string
          amount: number
          method: string
          occurred_on: string
          status: 'posted' | 'voided'
          voided_at: string | null
          created_by: string
          created_at: string
        }
        Insert: never
        Update: never
        Relationships: []
      }
      goal_achievements: {
        Row: {
          id: string
          owner_id: string
          goal_id: string | null
          goal_name: string
          icon: string
          target_amount: number
          target_date: string | null
          reached_at: string
          seen_at: string | null
          created_at: string
        }
        Insert: never
        Update: never
        Relationships: []
      }
      user_badges: {
        Row: {
          id: string
          owner_id: string
          badge_key: string
          goal_id: string | null
          goal_name: string | null
          target_amount: number | null
          earned_at: string
          seen_at: string | null
          created_at: string
        }
        Insert: never
        Update: never
        Relationships: []
      }
      group_trips: {
        Row: {
          group_id: string
          starts_on: string
          ends_on: string
          budget: number | null
          destination?: string | null
          currency?: 'ARS' | 'USD'
          updated_by: string
          created_at: string
          updated_at: string
        }
        Insert: never
        Update: never
        Relationships: []
      }
      trip_bookings: {
        Row: {
          id: string
          owner_id: string
          trip_id: string | null
          group_id: string | null
          scope: 'personal' | 'shared'
          kind: 'transport' | 'lodging' | 'other'
          subtype: string | null
          title: string
          origin: string | null
          destination: string | null
          address: string | null
          starts_on: string | null
          ends_on: string | null
          total: number
          currency: 'ARS' | 'USD'
          pay_deadline: string | null
          notes: string | null
          status: 'active' | 'cancelled'
          cancelled_at: string | null
          created_at: string
        }
        Insert: {
          trip_id?: string | null
          group_id?: string | null
          scope?: 'personal' | 'shared'
          kind: 'transport' | 'lodging' | 'other'
          subtype?: string | null
          title: string
          origin?: string | null
          destination?: string | null
          address?: string | null
          starts_on?: string | null
          ends_on?: string | null
          total: number
          currency?: 'ARS' | 'USD'
          pay_deadline?: string | null
          notes?: string | null
        }
        Update: {
          scope?: 'personal' | 'shared'
          kind?: 'transport' | 'lodging' | 'other'
          subtype?: string | null
          title?: string
          origin?: string | null
          destination?: string | null
          address?: string | null
          starts_on?: string | null
          ends_on?: string | null
          total?: number
          currency?: 'ARS' | 'USD'
          pay_deadline?: string | null
          notes?: string | null
          status?: 'active' | 'cancelled'
          cancelled_at?: string | null
        }
        Relationships: []
      }
      trip_booking_participants: {
        Row: { booking_id: string; user_id: string }
        Insert: { booking_id: string; user_id: string }
        Update: never
        Relationships: []
      }
      trip_side_expenses: {
        Row: {
          id: string
          owner_id: string
          trip_id: string | null
          booking_id: string | null
          amount: number
          currency: 'ARS' | 'USD'
          fx_rate: number | null
          description: string | null
          occurred_on: string
          trip_category: string | null
          funding: 'external' | 'savings'
          ahorro_entry_id: string | null
          status: RowStatus
          created_at: string
        }
        Insert: never
        Update: never
        Relationships: []
      }
      trip_categories: {
        Row: { id: string; owner_id: string; name: string; icon: string; created_at: string }
        Insert: { name: string; icon?: string }
        Update: { name?: string; icon?: string }
        Relationships: []
      }
      trip_member_prefs: {
        Row: {
          user_id: string
          group_id: string
          fund_source: 'balance' | 'savings' | 'external'
          fund_account_id: string | null
          fund_ahorro_currency: 'ARS' | 'USD' | null
        }
        Insert: {
          group_id: string
          fund_source: 'balance' | 'savings' | 'external'
          fund_account_id?: string | null
          fund_ahorro_currency?: 'ARS' | 'USD' | null
        }
        Update: {
          fund_source?: 'balance' | 'savings' | 'external'
          fund_account_id?: string | null
          fund_ahorro_currency?: 'ARS' | 'USD' | null
        }
        Relationships: []
      }
      installment_plans: {
        Row: {
          id: string
          owner_id: string
          account_id: string
          category_id: string
          description: string
          total_amount: number
          installments_count: number
          first_number: number
          purchase_on: string
          first_statement_closing_on: string
          status: RowStatus
          voided_at: string | null
          created_at: string
        }
        Insert: never
        Update: never
        Relationships: []
      }
      transfers: {
        Row: {
          id: string
          owner_id: string
          from_account_id: string
          to_account_id: string
          amount: number
          occurred_on: string
          note: string | null
          status: RowStatus
          voided_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          from_account_id: string
          to_account_id: string
          amount: number
          occurred_on?: string
          note?: string | null
        }
        Update: {
          from_account_id?: string
          to_account_id?: string
          amount?: number
          occurred_on?: string
          note?: string | null
          status?: RowStatus
        }
        Relationships: []
      }
      groups: {
        Row: {
          id: string
          name: string
          kind: GroupKind
          currency: string
          created_by: string
          archived_at: string | null
          /** Current photo in the private "group-photos" bucket (migration 20261116000000). */
          photo_path?: string | null
          created_at: string
          updated_at: string
        }
        Insert: never
        Update: never
        Relationships: []
      }
      group_members: {
        Row: {
          group_id: string
          user_id: string
          role: GroupRole
          joined_at: string
          left_at: string | null
        }
        Insert: never
        Update: never
        Relationships: []
      }
      group_invites: {
        Row: {
          id: string
          group_id: string
          code: string
          created_by: string
          expires_at: string
          max_uses: number
          uses: number
          revoked_at: string | null
          created_at: string
          personal?: boolean
        }
        Insert: never
        Update: never
        Relationships: []
      }
      shared_expenses: {
        Row: {
          id: string
          group_id: string
          paid_by: string
          amount: number
          description: string
          template_slug: string | null
          occurred_on: string
          split_method: SplitMethod
          status: RowStatus
          voided_at: string | null
          created_by: string
          created_at: string
          updated_at: string
        }
        Insert: never
        Update: never
        Relationships: []
      }
      shared_expense_splits: {
        Row: {
          expense_id: string
          group_id: string
          user_id: string
          share_amount: number
          percent: number | null
        }
        Insert: never
        Update: never
        Relationships: []
      }
      settlements: {
        Row: {
          id: string
          group_id: string
          from_user: string
          to_user: string
          amount: number
          occurred_on: string
          note: string | null
          status: RowStatus
          voided_at: string | null
          created_by: string
          created_at: string
          updated_at: string
        }
        Insert: never
        Update: never
        Relationships: []
      }
      budgets: {
        Row: {
          id: string
          owner_id: string
          category_id: string
          amount: number
          archived_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          category_id: string
          amount: number
        }
        Update: {
          amount?: number
          archived_at?: string | null
        }
        Relationships: []
      }
      ai_usage: {
        Row: {
          id: string
          owner_id: string
          feature: string
          created_at: string
        }
        Insert: Record<never, never>
        Update: Record<never, never>
        Relationships: []
      }
      /** Migration 20261120000000: a person reads their own tickets; tickets are created by create_support_ticket(). */
      support_tickets: {
        Row: {
          id: string
          user_id: string
          subject: string
          message: string
          status: 'open' | 'resolved'
          reply: string | null
          replied_at: string | null
          resolved_at: string | null
          created_at: string
        }
        Insert: Record<never, never>
        Update: Record<never, never>
        Relationships: []
      }
      /** Migration 20261106000000_moni_plus: clients can only read their own row. */
      plus_entitlements: {
        Row: {
          user_id: string
          source: string
          granted_at: string
          expires_at: string
        }
        Insert: Record<never, never>
        Update: Record<never, never>
        Relationships: []
      }
      /** Migration 20261112000000_mp_expense_autoimport: the owner can only read their own rows (writes: RPCs). */
      mp_imported_payments: {
        Row: {
          payment_id: string
          owner_id: string
          transaction_id: string | null
          mp_status: string
          outcome: 'posted' | 'voided' | 'skipped_subscription' | 'needs_review'
          amount: number
          occurred_on: string
          merchant: string | null
          suggested_subscription_id: string | null
          duplicate_dismissed: boolean
        }
        Insert: Record<never, never>
        Update: Record<never, never>
        Relationships: []
      }
      /** Only the columns the Mercado Pago import UI reads (to name the suggested subscription). */
      subscriptions: {
        Row: { id: string; name: string }
        Insert: Record<never, never>
        Update: Record<never, never>
        Relationships: []
      }
      /** Migration 20261220000000: owner-maintained prices; clients read the public columns only. */
      subscription_reference_prices: {
        Row: {
          id: number
          service_id: string
          plan: string | null
          currency: string
          monthly_amount: number | null
          yearly_amount: number | null
          source_url: string
          checked_on: string
          updated_at: string
          /** Migration 20261222000000: true = taxes included, false = not included, null = unknown. */
          tax_included: boolean | null
        }
        Insert: Record<never, never>
        Update: Record<never, never>
        Relationships: []
      }
      /** Migration 20261221000000: owner can read and delete; rows are created only by save_assistant_memory(). */
      assistant_memories: {
        Row: {
          id: string
          user_id: string
          kind: 'goal' | 'concern' | 'preference' | 'context'
          content: string
          created_at: string
          updated_at: string
        }
        Insert: Record<never, never>
        Update: Record<never, never>
        Relationships: []
      }
      /**
       * Migration 20270112000000: Apple Pay purchase charged in a foreign currency and recorded in pesos, with the pending
       * choice to annotate it in USD. Owner can read; rows are written only by the ingest and resolve_wallet_fx_choice().
       */
      wallet_fx_choices: {
        Row: {
          id: string
          user_id: string
          transaction_id: string
          merchant: string
          original_currency: 'USD' | 'EUR' | 'GBP' | 'BRL'
          original_amount: number
          usd_amount: number
          fx_rate_ars_per_usd: number
          ars_amount: number
          status: 'pending' | 'resolved'
          choice: 'pesos' | 'usd' | null
          created_at: string
          resolved_at: string | null
        }
        Insert: Record<never, never>
        Update: Record<never, never>
        Relationships: []
      }
      /**
       * Migration 20270114000000: Apple Pay payment with no account to post it on, kept until the person creates an account,
       * picks one or dismisses it. Owner can read; rows are written only by the ingest and resolve_wallet_pending_payment().
       */
      wallet_pending_payments: {
        Row: {
          id: string
          owner_id: string
          amount: number
          merchant: string
          note: string | null
          card: string | null
          dedupe_key: string
          received_at: string
          status: 'pending' | 'resolved' | 'dismissed'
          transaction_id: string | null
          created_at: string
          resolved_at: string | null
        }
        Insert: Record<never, never>
        Update: Record<never, never>
        Relationships: []
      }
    }
    Views: {
      account_balances: {
        Row: {
          account_id: string
          owner_id: string
          currency: string
          archived_at: string | null
          opening_balance: number
          balance: number
        }
        Relationships: []
      }
      /** Migration 20261226000000: one row per credit card of the caller. */
      card_scheduled_commitments: {
        Row: {
          account_id: string
          scheduled_total: number
          scheduled_count: number
          due_total: number
          due_count: number
        }
        Relationships: []
      }
    }
    Functions: {
      complete_onboarding: {
        Args: { p_goals: string[]; p_template_slugs: string[] }
        Returns: undefined
      }
      /** Proposed migration 20261028000000_onboarding_preferences. */
      complete_onboarding_v2: {
        Args: {
          p_goals: string[]
          p_template_slugs: string[]
          p_custom_categories?: Json
          p_secondary_currency?: string | null
          p_notifications_opt_in?: boolean | null
        }
        Returns: undefined
      }
      /** Migration 20261029000000: records the difference as one adjustment; returns it. */
      adjust_account_balance: {
        Args: { p_account: string; p_target: number; p_note?: string | null }
        Returns: number
      }
      /** Migration 20261034000000: creates the account and its opening movement in one transaction. */
      create_account_with_opening: {
        Args: {
          p_name: string
          p_kind: string
          p_amount: number
          p_source: string
          p_category?: string | null
          p_on?: string | null
        }
        Returns: string
      }
      /** Migration 20261034000000: turns opening_balance into a movement; returns the amount. */
      classify_opening_balance: {
        Args: {
          p_account: string
          p_source: string
          p_category?: string | null
          p_on?: string | null
        }
        Returns: number
      }
      /** Migration 20261101000000 (subscriptions). */
      get_subscription_overview: { Args: { p_today?: string | null }; Returns: Json }
      /** Migration 20261221000000: returns the saved (or already existing) note plus already_saved. */
      save_assistant_memory: { Args: { p_kind: string; p_content: string }; Returns: Json }
      delete_assistant_memory: { Args: { p_id: string }; Returns: boolean }
      process_my_due_subscriptions: { Args: Record<string, never>; Returns: number }
      create_subscription: {
        Args: {
          p_service: string
          p_name: string
          p_plan: string | null
          p_amount: number
          p_period: string
          p_next_on: string
          p_account: string
          p_category: string
          p_remind?: boolean
          p_request_key?: string | null
          /** Migration 20270105000000: 'ARS' (default) or 'USD'. */
          p_currency?: string | null
          p_usd_amount?: number | null
        }
        Returns: string
      }
      update_subscription: {
        Args: {
          p_id: string
          p_name: string
          p_plan: string | null
          p_amount: number
          p_period: string
          p_next_on: string
          p_account: string
          p_category: string
          p_remind: boolean
          /** Migration 20270105000000: null keeps the current currency. */
          p_currency?: string | null
          p_usd_amount?: number | null
        }
        Returns: undefined
      }
      set_subscription_status: { Args: { p_id: string; p_status: string }; Returns: undefined }
      mark_subscription_charge_not_charged: { Args: { p_charge: string }; Returns: undefined }
      link_subscription_charge: {
        Args: { p_charge: string; p_transaction: string }
        Returns: undefined
      }
      dismiss_subscription_duplicate: { Args: { p_charge: string }; Returns: undefined }
      /** Migration 20261103000000 (savings goals). */
      get_savings_overview: { Args: { p_today?: string | null }; Returns: Json }
      /** Migration 20261118000000: monthly history per goal for the progress chart, and goal life dates. */
      get_savings_plan_data: { Args: Record<never, never>; Returns: Json }
      claim_goal_rewards: { Args: Record<never, never>; Returns: undefined }
      mark_goal_rewards_seen: { Args: Record<never, never>; Returns: undefined }
      create_savings_goal: {
        Args: {
          p_name: string
          p_icon: string
          p_target: number
          p_account: string
          p_target_date?: string | null
          p_initial?: number | null
          p_frequency?: string
          p_suggested?: number | null
          p_remind?: boolean
          p_first_reminder_on?: string | null
          p_request_key?: string | null
        }
        Returns: string
      }
      update_savings_goal: {
        Args: {
          p_goal: string
          p_name: string
          p_icon: string
          p_target: number
          p_account: string
          p_target_date: string | null
          p_frequency: string
          p_suggested: number | null
          p_remind: boolean
          p_first_reminder_on: string | null
        }
        Returns: undefined
      }
      set_savings_goal_status: {
        Args: { p_goal: string; p_status: string; p_release?: boolean }
        Returns: undefined
      }
      get_my_notice_prefs_extra: {
        Args: Record<never, never>
        Returns: {
          expense_added_push: boolean
          center_payments_due: boolean
          center_price_changes: boolean
          center_budgets: boolean
          mp_import_push?: boolean
        }[]
      }
      set_notice_prefs_extra: {
        Args: {
          p_expense_added_push: boolean
          p_center_payments_due: boolean
          p_center_price_changes: boolean
          p_center_budgets: boolean
          p_mp_import_push?: boolean | null
        }
        Returns: undefined
      }
      mark_center_notices_read: {
        Args: { p_keys: string[] }
        Returns: undefined
      }
      set_default_account: {
        Args: { p_account_id: string | null }
        Returns: undefined
      }
      set_guide_status: {
        Args: { p_status: string }
        Returns: undefined
      }
      /** Migration 20261205000000_notice_cleanup. */
      delete_my_notices: {
        Args: { p_ids?: string[] | null }
        Returns: number
      }
      dismiss_center_notices: {
        Args: { p_keys: string[] }
        Returns: undefined
      }
      purge_old_notices: {
        Args: Record<string, never>
        Returns: undefined
      }
      create_ahorro_entry: {
        Args: {
          p_currency: string
          p_kind: string
          p_amount: number
          p_on?: string | null
          p_note?: string | null
          p_account?: string | null
          p_request_key?: string | null
        }
        Returns: string
      }
      void_ahorro_entry: {
        Args: { p_entry: string }
        Returns: undefined
      }
      add_goal_deposit: {
        Args: {
          p_goal: string
          p_amount: number
          p_on?: string | null
          p_note?: string | null
          p_request_key?: string | null
        }
        Returns: string
      }
      withdraw_goal_reserve: {
        Args: {
          p_goal: string
          p_amount: number
          p_on?: string | null
          p_note?: string | null
          p_request_key?: string | null
        }
        Returns: string
      }
      void_goal_movement: { Args: { p_movement: string }; Returns: undefined }
      /** Migration 20270104000000 (dollar savings goals). */
      create_usd_savings_goal: {
        Args: {
          p_name: string
          p_icon: string
          p_target: number
          p_target_date?: string | null
          p_initial?: number | null
          p_frequency?: string
          p_suggested?: number | null
          p_remind?: boolean
          p_first_reminder_on?: string | null
          p_add_to_savings?: boolean
          p_request_key?: string | null
        }
        Returns: string
      }
      update_usd_savings_goal: {
        Args: {
          p_goal: string
          p_name: string
          p_icon: string
          p_target: number
          p_target_date: string | null
          p_frequency: string
          p_suggested: number | null
          p_remind: boolean
          p_first_reminder_on: string | null
        }
        Returns: undefined
      }
      add_usd_goal_deposit: {
        Args: {
          p_goal: string
          p_amount: number
          p_on?: string | null
          p_note?: string | null
          p_request_key?: string | null
          p_add_to_savings?: boolean
        }
        Returns: string
      }
      withdraw_usd_goal: {
        Args: {
          p_goal: string
          p_amount: number
          p_on?: string | null
          p_note?: string | null
          p_request_key?: string | null
        }
        Returns: string
      }
      void_usd_goal_movement: { Args: { p_movement: string }; Returns: undefined }
      set_usd_goal_status: {
        Args: { p_goal: string; p_status: string; p_release?: boolean }
        Returns: undefined
      }
      snooze_goal_reminder: { Args: { p_goal: string; p_until: string }; Returns: undefined }
      skip_goal_reminder: { Args: { p_goal: string }; Returns: undefined }
      /** Migration 20261102000000 (fixed expenses). */
      get_fixed_expense_overview: { Args: { p_today?: string | null }; Returns: Json }
      get_fixed_expense_duplicates: {
        Args: {
          p_occurrence: string
          p_amount: number
          p_paid_on: string
          p_account?: string | null
        }
        Returns: Json
      }
      process_my_fixed_expenses: { Args: Record<string, never>; Returns: number }
      create_fixed_expense: {
        Args: {
          p_kind: string
          p_name: string
          p_amount: number
          p_period: string
          p_next_on: string
          p_account: string
          p_category: string
          p_remind?: boolean
          p_request_key?: string | null
        }
        Returns: string
      }
      update_fixed_expense: {
        Args: {
          p_id: string
          p_name: string
          p_amount: number
          p_period: string
          p_next_on: string
          p_account: string
          p_category: string
          p_remind: boolean
        }
        Returns: undefined
      }
      set_fixed_expense_status: { Args: { p_id: string; p_status: string }; Returns: undefined }
      register_fixed_expense_payment: {
        Args: {
          p_occurrence: string
          p_amount: number
          p_paid_on: string
          p_account?: string | null
          p_update_estimate?: boolean
          p_request_key?: string | null
        }
        Returns: string
      }
      link_fixed_expense_payment: {
        Args: { p_occurrence: string; p_transaction: string }
        Returns: string
      }
      skip_fixed_expense_occurrence: { Args: { p_occurrence: string }; Returns: undefined }
      reschedule_fixed_expense_occurrence: {
        Args: { p_occurrence: string; p_new_date: string }
        Returns: undefined
      }
      void_fixed_expense_payment: { Args: { p_payment: string }; Returns: undefined }
      correct_fixed_expense_payment: {
        Args: { p_payment: string; p_amount: number; p_paid_on: string }
        Returns: undefined
      }
      /** Migration 20261030000000. */
      create_installment_purchase: {
        Args: {
          p_account: string
          p_description: string
          p_category: string
          p_total: number
          p_count: number
          p_current_number?: number
          p_purchase_on?: string | null
          p_first_closing?: string | null
          p_request_key?: string | null
        }
        Returns: string
      }
      rename_installment_plan: {
        Args: { p_plan_id: string; p_description: string }
        Returns: string
      }
      void_installment_plan: {
        Args: { p_plan: string }
        Returns: number
      }
      /** Migration 20261226000000. Returns { id, amount, status, planned_amount }. */
      confirm_installment: {
        Args: { p_transaction_id: string; p_amount?: number | null }
        Returns: Json
      }
      /** Migration 20261226000000. Returns how many installments were confirmed. */
      confirm_due_installments: {
        Args: { p_plan_id?: string | null }
        Returns: number
      }
      get_card_overview: {
        Args: { p_account: string; p_today?: string | null }
        Returns: Json
      }
      get_month_summary: {
        Args: { p_month: string }
        Returns: Json
      }
      get_period_summary: {
        Args: { p_from: string; p_to: string }
        Returns: Json
      }
      get_ant_expenses: {
        Args: { p_month: string; p_max_amount?: number | null }
        Returns: Json
      }
      get_budget_status: {
        Args: { p_month: string }
        Returns: Json
      }
      suggest_budgets: {
        Args: Record<never, never>
        Returns: Json
      }
      /** Plus end date for the caller, or null on Free. */
      my_plus_status: {
        Args: Record<never, never>
        Returns: string | null
      }
      /** Migration 20261112000000: the caller's Mercado Pago link (no tokens); zero rows when never linked. */
      get_my_mp_connection: {
        Args: Record<never, never>
        Returns: {
          status: 'active' | 'needs_reconnect' | 'plus_lapsed' | 'unlinked'
          mp_user_id: string
          import_since: string
          last_sync_at: string | null
          last_error_class: string | null
        }[]
      }
      /** Migration 20261112000200: imports that look like a manual expense already loaded. */
      get_mp_import_duplicates: {
        Args: Record<never, never>
        Returns: {
          payment_id: string
          transaction_id: string
          duplicate_transaction_id: string
          occurred_on: string
          duplicate_occurred_on: string
          amount: number
        }[]
      }
      /** Migration 20261112000300: hides one possible duplicate. Idempotent. */
      dismiss_mp_import_duplicate: { Args: { p_payment_id: string }; Returns: undefined }
      /** Migration 20261113000000: registers (or reassigns) this browser's web push endpoint for the caller. */
      register_push_subscription: {
        Args: { p_endpoint: string; p_p256dh: string; p_auth: string; p_user_agent: string }
        Returns: undefined
      }
      /** Migration 20261120000000: true when the caller's account is suspended (never the reason). */
      my_account_suspended: { Args: Record<never, never>; Returns: boolean }
      /** Migration 20261120000000: opens a support ticket (5 per rolling 24 h; 'too_many_tickets' beyond that). */
      create_support_ticket: { Args: { p_subject: string; p_message: string }; Returns: string }
      is_plus: {
        Args: Record<never, never>
        Returns: boolean
      }
      /** New (or existing) Plus end date; null when the code is wrong. */
      redeem_promo_code: {
        Args: { p_code: string }
        Returns: string | null
      }
      consume_ai_quota: {
        Args: { p_feature: string; p_daily_limit?: number }
        Returns: number
      }
      create_group: {
        Args: { p_name: string; p_kind: GroupKind }
        Returns: string
      }
      open_my_notice: {
        Args: { p_id: string }
        Returns: string
      }
      /** Migration 20270112000000. Idempotent: an already resolved choice is returned unchanged. */
      resolve_wallet_fx_choice: {
        Args: { p_choice_id: string; p_choice: 'pesos' | 'usd' }
        Returns: Json
      }
      /** Migration 20270114000000: the caller's pending Apple Pay payments (no account yet), newest first, max 20. */
      list_wallet_pending_payments: {
        Args: Record<never, never>
        Returns: { id: string; amount: number; merchant: string; card: string | null; received_at: string }[]
      }
      /** Migration 20270114000000. Idempotent: an already resolved or dismissed payment is returned unchanged. */
      resolve_wallet_pending_payment: {
        Args: { p_id: string; p_action: 'create_account' | 'use_account' | 'dismiss'; p_account_id?: string }
        Returns: Json
      }
      keep_subscription_increase: {
        Args: { p_subscription_id: string; p_before_charge_id: string; p_last_charge_id: string }
        Returns: string
      }
      remind_subscription_increase: {
        Args: { p_subscription_id: string; p_before_charge_id: string; p_last_charge_id: string; p_remind_on: string }
        Returns: string
      }
      create_group_invite: {
        Args: { p_group: string }
        Returns: string
      }
      create_personal_group_invite: {
        Args: { p_group: string }
        Returns: string
      }
      revoke_group_invite: {
        Args: { p_invite: string }
        Returns: undefined
      }
      join_group: {
        Args: { p_code: string }
        Returns: string | null
      }
      set_group_photo: {
        Args: { p_group: string; p_path: string | null }
        Returns: string | null
      }
      add_group_guest: {
        Args: { p_group: string; p_name: string; p_alias?: string }
        Returns: string
      }
      update_group_guest: {
        Args: { p_guest: string; p_name: string; p_alias?: string }
        Returns: undefined
      }
      remove_group_guest: {
        Args: { p_guest: string }
        Returns: undefined
      }
      create_guest_expense: {
        Args: {
          p_group: string
          p_description: string
          p_amount: number
          p_occurred_on: string | null
          p_template_slug: string | null
          p_method_label: string
          p_payers: Json
          p_shares: Json
          p_payer_account_id?: string | null
          p_replaces_kind?: string | null
          p_replaces_id?: string | null
        }
        Returns: string
      }
      void_guest_expense: {
        Args: { p_expense: string }
        Returns: undefined
      }
      create_guest_settlement: {
        Args: {
          p_group: string
          p_from: string
          p_to: string
          p_amount: number
          p_method: string
          p_occurred_on: string | null
          p_account_id?: string | null
        }
        Returns: string
      }
      void_guest_settlement: {
        Args: { p_settlement: string }
        Returns: undefined
      }
      link_group_guest: {
        Args: { p_guest: string; p_user: string }
        Returns: undefined
      }
      remind_debt: {
        Args: {
          p_group: string
          p_debtor: string
          p_amount: number
          p_transfer_label?: string | null
          p_transfer_alias?: string | null
          p_transfer_cbu?: string | null
        }
        Returns: string
      }
      report_payment: {
        Args: { p_group: string; p_creditor: string; p_amount: number; p_account_id?: string }
        Returns: string
      }
      confirm_payment_report: {
        Args: { p_report: string; p_account_id: string }
        Returns: string | null
      }
      reject_payment_report: {
        Args: { p_report: string }
        Returns: undefined
      }
      cancel_payment_report: {
        Args: { p_report: string }
        Returns: undefined
      }
      set_group_trip: {
        Args: {
          p_group: string
          p_starts_on: string
          p_ends_on: string
          p_budget: number | null
          p_destination?: string | null
          p_currency?: 'ARS' | 'USD'
        }
        Returns: undefined
      }
      add_trip_expense: {
        Args: {
          /** null only for a payment of a personal booking of a group trip. */
          p_trip: string | null
          p_amount: number
          p_currency: 'ARS' | 'USD'
          p_fx_rate?: number | null
          p_description?: string | null
          p_on?: string | null
          p_category?: string | null
          p_funding?: 'balance' | 'savings' | 'external'
          p_account?: string | null
          p_ahorro_currency?: 'ARS' | 'USD' | null
          p_booking?: string | null
        }
        Returns: Json
      }
      void_trip_side_expense: {
        Args: { p_id: string }
        Returns: undefined
      }
      link_shared_expense_booking: {
        Args: { p_expense: string; p_booking: string | null }
        Returns: undefined
      }
      set_trip_expense_rate: {
        Args: { p_kind: 'transaction' | 'side'; p_id: string; p_rate: number }
        Returns: undefined
      }
      fund_shared_payment_from_savings: {
        Args: { p_expense: string }
        Returns: undefined
      }
      get_group_booking_paid: {
        Args: { p_group: string }
        Returns: { booking_id: string; paid: number }[]
      }
      preview_group_invite: {
        Args: { p_code: string }
        Returns: string | null
      }
      leave_group: {
        Args: { p_group: string }
        Returns: undefined
      }
      update_group_name: {
        Args: { p_group: string; p_name: string }
        Returns: undefined
      }
      create_group_recurring: {
        Args: {
          p_group: string
          p_name: string
          p_template_slug: string | null
          p_amount: number
          p_period: string
          p_anchor_on: string
          p_paid_by: string
          p_split_method: string
          p_participants: string[]
          p_percents: number[] | null
          p_request_key: string | null
        }
        Returns: string
      }
      update_group_recurring: {
        Args: {
          p_id: string
          p_name: string
          p_template_slug: string | null
          p_amount: number
          p_period: string
          p_anchor_on: string
          p_paid_by: string
          p_split_method: string
          p_participants: string[]
          p_percents: number[] | null
        }
        Returns: undefined
      }
      set_group_recurring_status: {
        Args: { p_id: string; p_status: string }
        Returns: undefined
      }
      process_group_recurring: {
        Args: { p_group: string }
        Returns: number
      }
      confirm_group_recurring_occurrence: {
        Args: { p_occurrence: string; p_amount: number | null; p_payer_account_id: string | null }
        Returns: string
      }
      skip_group_recurring_occurrence: {
        Args: { p_occurrence: string }
        Returns: undefined
      }
      get_group_recurring: {
        Args: { p_group: string }
        Returns: {
          id: string
          name: string
          template_slug: string | null
          amount: number
          period: string
          anchor_on: string
          next_due_on: string
          paid_by: string
          paid_by_name: string
          split_method: string
          status: string
          participants: { user_id: string; name: string; percent: number | null }[]
        }[]
      }
      get_group_recurring_occurrences: {
        Args: { p_group: string }
        Returns: {
          id: string
          recurring_id: string
          period_key: string
          due_on: string
          amount: number
          status: string
          expense_id: string | null
          resolved_at: string | null
        }[]
      }
      get_my_notification_prefs: {
        Args: Record<never, never>
        Returns: { debt_reminders: boolean; payments_reported: boolean; payments_answered: boolean; hide_details: boolean }[]
      }
      set_notification_prefs: {
        Args: { p_debt_reminders: boolean; p_payments_reported: boolean; p_payments_answered: boolean; p_hide_details: boolean }
        Returns: undefined
      }
      get_my_contacts: {
        Args: Record<never, never>
        Returns: { user_id: string; display_name: string | null; avatar_url: string | null }[]
      }
      get_hidden_contacts: {
        Args: Record<never, never>
        Returns: { user_id: string; display_name: string | null; avatar_url: string | null; hidden: boolean; blocked: boolean }[]
      }
      set_contact_pref: {
        Args: { p_contact: string; p_hidden: boolean; p_blocked: boolean }
        Returns: undefined
      }
      invite_contact: {
        Args: { p_group: string; p_user: string }
        Returns: string
      }
      respond_group_invitation: {
        Args: { p_invitation: string; p_accept: boolean }
        Returns: string | null
      }
      cancel_group_invitation: {
        Args: { p_invitation: string }
        Returns: undefined
      }
      get_group_invitations: {
        Args: { p_group: string }
        Returns: {
          invitation_id: string
          user_id: string
          display_name: string | null
          avatar_url: string | null
          status: string
          created_at: string
        }[]
      }
      get_my_group_invitations: {
        Args: Record<never, never>
        Returns: { invitation_id: string; group_id: string; group_name: string; invited_by_name: string; created_at: string }[]
      }
      request_join_group: {
        Args: { p_code: string }
        Returns: { result: 'joined' | 'pending' | 'already_member' | 'invalid'; group_id: string | null }[]
      }
      approve_join_request: {
        Args: { p_request: string }
        Returns: string | null
      }
      reject_join_request: {
        Args: { p_request: string }
        Returns: undefined
      }
      cancel_join_request: {
        Args: { p_request: string }
        Returns: undefined
      }
      get_join_requests: {
        Args: { p_group: string }
        Returns: {
          request_id: string
          user_id: string
          display_name: string | null
          avatar_url: string | null
          created_at: string
        }[]
      }
      get_my_join_requests: {
        Args: Record<never, never>
        Returns: { request_id: string; group_id: string; group_name: string; status: string; created_at: string }[]
      }
      hide_group_for_me: {
        Args: { p_group: string }
        Returns: undefined
      }
      restore_group_for_me: {
        Args: { p_group: string }
        Returns: undefined
      }
      purge_group_for_me: {
        Args: { p_group: string }
        Returns: Json
      }
      archive_group_for_all: {
        Args: { p_group: string; p_name_confirmation: string }
        Returns: undefined
      }
      set_member_role: {
        Args: { p_group: string; p_user: string; p_role: GroupRole }
        Returns: undefined
      }
      get_my_hidden_and_archived_groups: {
        Args: Record<never, never>
        Returns: {
          id: string
          name: string
          kind: GroupKind
          role: GroupRole
          member_count: number
          my_net: number
          last_activity: string
          hidden_at: string | null
          archived_at: string | null
        }[]
      }
      get_group_members: {
        Args: { p_group: string }
        Returns: {
          user_id: string
          display_name: string | null
          avatar_url: string | null
          role: GroupRole
          joined_at: string
          left_at: string | null
        }[]
      }
      create_shared_expense: {
        Args: {
          p_group: string
          p_amount: number
          p_description: string
          p_template_slug: string | null
          p_occurred_on: string
          p_paid_by: string
          p_split_method: SplitMethod
          p_participants: string[]
          p_percents?: number[] | null
          p_payer_account_id?: string | null
          /** Editing: the expense this one replaces ('transaction' | 'shared' | 'guest'), voided in the same step. */
          p_replaces_kind?: string | null
          p_replaces_id?: string | null
        }
        Returns: string
      }
      convert_shared_to_expense: {
        Args: {
          p_kind: string
          p_id: string
          p_account: string
          p_category: string
          p_note?: string | null
        }
        Returns: string
      }
      void_shared_expense: {
        Args: { p_expense: string }
        Returns: undefined
      }
      create_settlement: {
        Args: {
          p_group: string
          p_to_user: string
          p_amount: number
          p_occurred_on?: string | null
          p_note?: string | null
          p_account_id?: string | null
        }
        Returns: string
      }
      record_settlement_receipt: {
        Args: { p_settlement: string; p_account_id: string }
        Returns: string
      }
      void_settlement: {
        Args: { p_settlement: string }
        Returns: undefined
      }
      get_group_balances: {
        Args: { p_group: string }
        Returns: Json
      }
      get_my_groups: {
        Args: Record<never, never>
        Returns: {
          id: string
          name: string
          kind: GroupKind
          role: GroupRole
          member_count: number
          my_net: number
          last_activity: string
          hidden_at: string | null
        }[]
      }
      is_group_member: {
        Args: { p_group: string }
        Returns: boolean
      }
    }
    Enums: Record<never, never>
    CompositeTypes: Record<never, never>
  }
}

export type Profile = Database['public']['Tables']['profiles']['Row']
export type CategoryTemplate = Database['public']['Tables']['category_templates']['Row']
export type Category = Database['public']['Tables']['categories']['Row']
export type Account = Database['public']['Tables']['accounts']['Row']
export type Transaction = Database['public']['Tables']['transactions']['Row']
export type TripRow = Database['public']['Tables']['trips']['Row']
export type PaymentReportRow = Database['public']['Tables']['payment_reports']['Row']
export type NotificationRow = Database['public']['Tables']['notifications']['Row']
export type GroupTripRow = Database['public']['Tables']['group_trips']['Row']
export type Budget = Database['public']['Tables']['budgets']['Row']
export type Transfer = Database['public']['Tables']['transfers']['Row']
export type Group = Database['public']['Tables']['groups']['Row']
export type GroupMemberRow = Database['public']['Tables']['group_members']['Row']
export type GroupInviteRow = Database['public']['Tables']['group_invites']['Row']
export type SharedExpenseRow = Database['public']['Tables']['shared_expenses']['Row']
export type SharedExpenseSplitRow = Database['public']['Tables']['shared_expense_splits']['Row']
export type SettlementRow = Database['public']['Tables']['settlements']['Row']
export type GroupGuestRow = Database['public']['Tables']['group_guests']['Row']
export type GroupGuestExpenseRow = Database['public']['Tables']['group_guest_expenses']['Row']
export type GroupGuestExpensePartRow =
  Database['public']['Tables']['group_guest_expense_parts']['Row']
export type GroupGuestSettlementRow = Database['public']['Tables']['group_guest_settlements']['Row']
