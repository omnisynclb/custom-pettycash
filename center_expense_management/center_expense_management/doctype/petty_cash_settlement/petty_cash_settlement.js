frappe.ui.form.on('Petty Cash Settlement', {
    onload: function(frm) {
        if (frm.is_new() && (!frm.doc.month_name || !frm.doc.settlement_year)) {
            const today = frappe.datetime.get_today().split('-');
            const months = [
                'January', 'February', 'March', 'April', 'May', 'June',
                'July', 'August', 'September', 'October', 'November', 'December'
            ];
            frm.set_value('month_name', months[cint(today[1]) - 1]);
            frm.set_value('settlement_year', cint(today[0]));
        }
    },

    setup: function(frm) {
        frm.set_query('cost_center', 'expenses', () => ({
            filters: {company: frm.doc.company, disabled: 0, is_group: 0}
        }));
        frm.set_query('account', function() {
            return {
                filters: {
                    company: frm.doc.company,
                    is_group: 0,
                    disabled: 0
                }
            };
        });
        frm.set_query('cost_center', function() {
            return {
                filters: {
                    company: frm.doc.company,
                    is_group: 0,
                    disabled: 0
                }
            };
        });
    },
    onload_post_render: function(frm) {
        const grid = frm.fields_dict.expenses.grid.wrapper.get(0);
        grid.addEventListener('click', function(event) {
            const invoice = event.target.closest('[data-fieldname="receipt"] .static-area, [data-fieldname="receipt"] .attached-file-link');
            if (invoice) {
                const name = invoice.closest('.grid-row')?.dataset.name;
                const url = frm.doc.expenses.find(row => row.name === name)?.receipt;
                if (url?.startsWith('/private/files/')) {
                    event.preventDefault();
                    event.stopPropagation();
                    window.open(encodeURI(url), '_blank', 'noopener,noreferrer');
                    return;
                }
            }
            if (!event.target.closest('[data-fieldname="receipt"] .btn-attach')) {
                return;
            }
            const row_name = event.target.closest('.grid-row')?.dataset.name;
            const row = (frm.doc.expenses || []).find(expense => expense.name === row_name);
            if (!row) {
                return;
            }

            event.preventDefault();
            event.stopPropagation();
            new frappe.ui.FileUploader({
                allow_multiple: false,
                make_attachments_public: false,
                on_success(file) {
                    if (!file.is_private) {
                        frappe.msgprint(__('Please upload the receipt as a private file.'));
                        return;
                    }
                    frappe.model.set_value(row.doctype, row.name, 'receipt', file.file_url);
                }
            });
        }, true);
    },
    center_officer: function(frm) {
        show_center_officer_details(frm);
        load_petty_cash_configuration(frm);
    },

    month_name: function(frm) {
        sync_settlement_month(frm);
    },

    settlement_year: function(frm) {
        sync_settlement_month(frm);
    },

    petty_cash_limit: function(frm) {
        calculate_totals(frm);
    },

    refresh: function(frm) {
        frm.fields_dict.expenses.grid.update_docfield_property('receipt', 'reqd',
            frm.is_new() || frm.doc.workflow_state === 'Draft' ? 1 : 0);
        show_center_officer_details(frm, frm.doc.__onload?.center_officer_details);
        if (frm.is_new()) {
            calculate_totals(frm);
        }
        configure_account_information(frm);
        configure_payment_information(frm);
        const pending = frm.doc.payment_status === 'Pending Journal Entry';
        frm.toggle_display('payment_date', pending || Boolean(frm.doc.payment_date));
        frm.toggle_display('payment_statement', Boolean(frm.doc.payment_statement));
        if (pending && frappe.user_roles.some(role => ['LSA Accountant', 'System Manager'].includes(role))) {
            frm.add_custom_button(__('Complete Payment'), () => complete_payment(frm));
        }

        frm.set_df_property('amount', 'read_only', 1);
        frm.set_df_property('payment_date', 'read_only', 1);

        if (frm.doc.workflow_state === 'Pending Finance Review' && frm.doc.account) {
            load_account_balance(frm);
        }
    },

    expenses_add: function(frm) {
        calculate_totals(frm);
    },

    expenses_remove: function(frm) {
        calculate_totals(frm);
    },

    account: function(frm) {
        load_account_balance(frm);
    },

    before_workflow_action: function(frm) {

        const return_actions = [
         'Return to Center Officer',
         'Return to Accountant',
         'Return to Finance',
         'Return to Operations'
        ];

       if (return_actions.includes(frm.selected_workflow_action)) {
          const action = frm.selected_workflow_action;

          frappe.dom.unfreeze();

          // Frappe waits for this promise before applying the selected workflow
          // action. Record the reason first, then let the framework perform the
          // transition once. Calling frm.workflow_action() here would execute a
          // second return after the document has already changed state.
          return new Promise(function(resolve) {
              frappe.prompt(
                 [
                      {
                          fieldname: 'return_reason',
                          fieldtype: 'Small Text',
                          label: __('Reason for Return'),
                          reqd: 1
                      }
                 ],
                 function(values) {
                    frm.call('add_return_comment', {
                        reason: values.return_reason,
                        action: action
                    }).then(resolve);
                },
                __('Return Settlement'),
                __('Return')
              );
          });
       }
        // Receipt required when Center Officer submits
        if (frm.selected_workflow_action === 'Submit for Accountant Review') {
            (frm.doc.expenses || []).forEach(function(row) {
                if (!row.receipt) {
                    frappe.throw(
                        __('Expense row {0}: Invoice/Receipt attachment is required before submission.', [row.idx])
                    );
                }
            });

            // One settlement per Center Officer per month
            if (frm.doc.center_officer && frm.doc.month) {
                let selected_date = frappe.datetime.str_to_obj(frm.doc.month);

                let month_start = frappe.datetime.obj_to_str(
                    new Date(
                        selected_date.getFullYear(),
                        selected_date.getMonth(),
                        1
                    )
                );

                let next_month = new Date(
                    selected_date.getFullYear(),
                    selected_date.getMonth() + 1,
                    1
                );

                let month_end = frappe.datetime.obj_to_str(next_month);

                frappe.call({
                    method: 'frappe.client.get_list',
                    args: {
                        doctype: 'Petty Cash Settlement',
                        filters: [
                            ['center_officer', '=', frm.doc.center_officer],
                            ['month', '>=', month_start],
                            ['month', '<', month_end],
                            ['name', '!=', frm.doc.name]
                        ],
                        fields: ['name'],
                        limit_page_length: 1
                    },
                    async: false,
                    callback: function(r) {
                        if (r.message && r.message.length > 0) {
                            frappe.throw(
                                __('This Center Officer already has a Petty Cash Settlement for {0}. Only one settlement is allowed per month.', [
                                    frappe.datetime.str_to_user(frm.doc.month).substring(0, 7)
                                ])
                            );
                        }
                    }
                });
            }
        }
    },

    validate: function(frm) {
        let limit = flt(frm.doc.petty_cash_limit);
        let total = flt(frm.doc.total_expenses);

        // Check that every expense has a positive amount
        (frm.doc.expenses || []).forEach(function(row) {
            if (flt(row.amount) <= 0) {
                frappe.throw(
                    __('Expense row {0}: Amount must be greater than 0.', [row.idx])
                );
            }
        });

        // Check that total expenses do not exceed the petty cash limit
        if (total > limit) {
            frappe.throw(
                __('Total Expenses cannot exceed the Petty Cash Limit.')
            );
        }
    }
});

function configure_account_information(frm) {
    const state = frm.doc.workflow_state || 'Draft';
    const visible_states = [
        'Pending Finance Review',
        'Pending Operations Approval',
        'Pending Director Approval',
        'Approved for Whish Payment',
        'Completed'
    ];
    const finance_can_edit = state === 'Pending Finance Review';

    frm.toggle_display('expense_account_section', visible_states.includes(state));
    frm.set_df_property('account', 'read_only', !finance_can_edit);
}

function complete_payment(frm) {
    const dialog = new frappe.ui.Dialog({
        title: __('Complete Payment'),
        fields: [
            {fieldname: 'payment_date', label: __('Payment Date'), fieldtype: 'Date', reqd: 1},
            {fieldname: 'payment_statement', label: __('Payment Statement'), fieldtype: 'Attach',
                reqd: 1, options: {make_attachments_public: false}}
        ],
        primary_action_label: __('Submit Journal Entry'),
        async primary_action(values) {
            await frm.call('complete_payment', values);
            dialog.hide();
            await frm.reload_doc();
        }
    });
    dialog.show();
}

function configure_payment_information(frm) {
    const state = frm.doc.workflow_state || 'Draft';
    const visible_states = [
        'Pending Finance Review',
        'Pending Operations Approval',
        'Pending Director Approval',
        'Approved for Whish Payment',
        'Completed'
    ];
    const finance_can_edit = state === 'Pending Finance Review';

    frm.toggle_display('payment_information_section', visible_states.includes(state));
    frm.set_df_property('payment_method', 'read_only', !finance_can_edit);
}

function sync_settlement_month(frm) {
    const months = [
        'January', 'February', 'March', 'April', 'May', 'June',
        'July', 'August', 'September', 'October', 'November', 'December'
    ];
    const month_number = months.indexOf(frm.doc.month_name) + 1;
    const year = cint(frm.doc.settlement_year);

    if (month_number > 0 && year >= 2000 && year <= 2100) {
        const value = `${year}-${String(month_number).padStart(2, '0')}`;
        frm.set_value('settlement_month', value);
        frm.set_value('month', `${value}-01`);
    }
}

frappe.ui.form.on('Petty Cash Expense', {
    amount: function(frm) {
        calculate_totals(frm);
    }
});

function load_petty_cash_configuration(frm) {
    if (!frm.doc.center_officer) {
        return;
    }

    const officer = frm.doc.center_officer;
    frm.call('load_petty_cash_configuration').then(function(response) {
        const config = response.message;
        if (!config || frm.doc.center_officer !== officer) {
            return;
        }

        show_center_officer_details(frm, config.center_officer_details);
        frm.set_value('cost_center', config.cost_center);
        frm.set_value('petty_cash_account', config.petty_cash_account);
        frm.set_value('petty_cash_limit', config.petty_cash_limit);

        calculate_totals(frm);
    });
}

function show_center_officer_details(frm, details) {
    const wrapper = frm.fields_dict.center_officer_details?.$wrapper;
    if (!wrapper) return;
    wrapper.empty();
    if (!details) return;
    for (const [label, value] of [
        [__('Employee Name'), details.employee_name],
        [__('Branch'), details.branch]
    ]) {
        $('<div class="mb-2"></div>').text(`${label}: ${value || __('Not set')}`).appendTo(wrapper);
    }
}

function load_account_balance(frm) {
    const account = frm.doc.account;
    if (!frm.doc.account) {
        frm.get_field('amount').set_input(0);
        return;
    }

    frm.call('load_account_balance').then(function(r){
        if (frm.doc.account !== account || r.message === undefined || r.message === null){
            return;
        }

        frm.get_field('amount').set_input(r.message);
   });
}

function calculate_totals(frm) {
    let total = 0;

    (frm.doc.expenses || []).forEach(function(row) {
        total += flt(row.amount);
    });

    frm.set_value('total_expenses', total);

    let limit = flt(frm.doc.petty_cash_limit);
    frm.set_value('remaining_balance', limit - total);
}
