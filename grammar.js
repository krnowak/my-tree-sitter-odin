/**
 * @file Odin grammar for tree-sitter
 * @author Krzesimir Nowak <qdlacz@gmail.com>
 * @license MIT
 */

/// <reference types="tree-sitter-cli/dsl" />
// @ts-check

// Abbreviations used below:
//
// nfs - no final semicolon
//
// nie - no "in" expression
//
// lhs - left hand side
//
// rhs - right hand side
//
// nlve - no literal value expression
//
// cc - control clause (means - no type literals allowed, uses the
//      nlve stuff)

// file_allow_newline is always true
//
// allow_field_separator returns true if got a comma, or an implicit
// semicolon followed by a closing brace/paren
//
// token_is_newline - implicit semicolon
//
// skip_possible_newline_for_literal - returns true if implicit semicolon was followed by t_openbrace, kw_else or kw_where
//
// parse_control_statement_semicolon_separator - returns true current token is t_semicolon
//
// expr_level:
//
// <0 - "in" and "not_in" not allowed in binary expression, compound literals not allowed in atom expressions (if allow_in_expr is also false)
//
// =0 - "in" and "not_in" allowed in binary expressions, compound literals allowed in atom expressions (if rhs and operand was a literal type)
//
// >0 - implicit semicolons ignored, "in" and "not_in" allowed in binary expressions, compound literals allowed in atom expressions (if rhs and operand was a literal type), "return" not allowed
//
// allow_range - allows range operators (.., ..< and ..=) in binary expressions
//
// allow_in_expr - allows "in" and "not_in" in binary expressions (even if expr_level is <0)
//
// allow_type - used only in parse_type_or_ident, basically allows nil operand and nil atom expressions, and cuts short parsing of procedure type in parse_operand
//
// this cutting short of procedure parsing may be important in cases like:
//
// foo : proc()
// { /* this is just a block, not a proc body */ }
//
// parse_type_or_ident can return nil, this seems to be only valid in parse_value_decl to make type optional in "foo : type [:=] value"
//
// About in and not_in - they are banned in expressions with
// expr_level being less than 0 (like in control statements) and if
// allow_in_expr is false. Or on other way: in and not_in are allowed
// in expressions with expr_level being zero or more, and in control
// expressions which set allow_in_expr to true. But note that above
// was only about in and not_in in expressions, but not about the
// statements - there is a flag (StmtAllowFlag_In) that controls if a
// statement can be an "in" statement.
//
// Currently expr_level being set to -1 exists in:
//
// - where clause of proc type
// - bit_field backing type and fields
// - struct directives and where clauses
// - union where clauses
// - parse_type_or_ident
// - if control statements (both init and cond)
// - when control statement
// - for control statements (all of init, cond and post)
// - switch control statements (type switch, init and tag)
//
// Currently allow_in_expr is set in following places:
//
// - if control statements (both init and cond) to true
// - when control statement to true
// - case clauses to true (not really, but we set it to true)
//
// Currently StmtAllowFlag_In is used in followed places:
//
// - range-based for
// - type switch
//
// Currently allow_range is set up in:
//
// - parse_value to true
// - bit_set elem type to true
// - slice expression, matrix index expression and index expression to false
// - in statement's rhs expression to true
// - case clauses to true (not really, but we set it to true)
//
// Or per item:
// - where clauses (proc, struct and union) - expr_level -1, DONE
// - bit_field fields - expr_level -1, DONE (types?)
// - struct directives - expr_level -1, DONE
// - if control statements - expr_level -1, allow_in_expr true, DONE
// - when control statement - expr_level -1, allow_in_expr true, DONE
// - for control statements - expr_level -1, StmtAllowFlag_In (range for), DONE
// - switch control statements - expr_level -1, StmtAllowFlag_In (type switch), DONE
// - value - allow_range true
// - bit_set elem type - allow_range true
// - slice, matrix index and index expressions - allow_range FALSE
// - "in" statement - allow_range true
// - case clause - allow_in_expr true, allow_range true


// Currently expr_level being -1 and allow_in_expr being set to true
// exist only for "if" and "when".
//
// Currently StmtAllowFlag_In is set for "range for" statements and
// for "type switch" statements.

// Conventions for directives:
//
// - Plain, standalone directive, not followed up by any operands or
//   args:
//
//        #foo -> (directive (d_foo))
//
// - "Directive calls":
//
//        #foo(bar) -> (directive (d_foo) (args (bar)))
//
//  - Directive followed up by operands:
//
//        #foo op -> (some_top_node (directive (d_foo)) (op))

// More about operands, atom expressions, nlve and {r,h}ls
//
// An operand is a base of an expression. On top of the operand, there
// is a chain of atom expressions. So, if we have "foo.bar{ ptr = &i
// }.i^", then "foo" is an operand, and ".bar", "{ ptr = &i }", ".i"
// and "^" are atom expressions. ".bar" is based on the operand "foo",
// "{…}" is based on ".bar" and so on. In AST form this could be represented as something like:
// (dereference
//   (selector
//     (typed_literal_value
//       (selector
//         (identifier "foo") <-- operand
//         (identifier "bar"))
//       (literal_value
//         (fields …)))
//     (identifier "i")))
//
// The rhs, lhs, nlve traits seem to be viral from the bottom-up. This
// means that if the basic thing like operand needs to differentiate
// between rhs and lhs, and nlve and not, then we end up with four
// kinds of operands (rhs, lhs, nlve rhs and nlve lhs). And these
// distinctions go up to atom expressions (so we end up with four
// variants of every atom expression, like four variants of call atom
// expression, four variants of matrix index atom expression, and so
// on).
//
// So it seems to be prudent to avoid such a proliferation of variants
// that are very easy to express in code, but not in the declarative
// manner like this grammar below.
//
// In Odin parser, the operand may be, among many other things, a
// naked literal value or an "inlining"/"tailing" directive
// (#force_inline, #force_no_inline, #must_tail). The directive is
// then followed by a unary expression. The lhs operands do not allow
// naked literal values, whereas rhs operands do allow. This is so we
// can have an assignment like "a = { 1, 2, 3 }". The nlve and
// non-nlve distinction is not directly used by the operand itself,
// but rather gets propagated to the unary expression that gets parsed
// after "inlining"/"tailing" directives. The nlve is about banning
// named literal values (so things like "[]int{ 1, 2, 3 }").
//
// In order to reduce the amount of the operand and atom expression
// variants, handling of naked literal values and "inlining"/"tailing"
// directives needs to be moved up from operands, so we could just
// have one variant of operands. Since atom expressions do not care
// about rhs vs lhs other than being based on either lhs or rhs
// operand, this handling would need to go also above atom
// expressions, to unary expressions. This seems doable for naked
// literal values, because probably any atom expression based directly
// on naked literal values is invalid code, because the type of the
// literal value is unspecified and can't be deduced from context.
//
// The "inlining"/"tailing" directives that are affected by nlve trait
// could be moved up to atom expressions as a special kind of operand,
// because atom expressions already need to care about nlve (the nlve
// atom expressions ban named literal values, and these atom
// expressions are used in e.g. "if" statement conditions).

const ALL_OPERATORS = 0;
const NO_IN_OPERATORS = 1;

module.exports = grammar({
  name : "odin",

  externals : $ => [
    $.invalid,
    // Multi-line comments can be nested, regexp can't handle
    // counting.
    //
    // Multi-line comment also preserves semicolon status in a useful
    // way - you can type a semicolon-inserting-token (like closing
    // bracket), insert a multi-line comment, close it and add a
    // backslash at the end of the line. This can't be done for
    // single-line comments - they will strip the backslash of the
    // special meaning, which means that typing comment after a
    // closing bracket may cause compilation error anyway. To
    // visualize, this compiles fine:
    //
    // M :: matrix[2, 3] /* a comment
    // for multiple
    // lines. */ \
    // f32
    //
    // Whereas there's no chance this will work:
    //
    // M :: matrix[2, 3] // comment eats this backslash -> \
    // f32
    $._ml_comment,
    $._sl_comment,
    // This is a newline or eof serving as a semicolon.
    $._implicit_semicolon,
    // Similar to implicit semicolon, but followed by an empty line.
    $._wide_implicit_semicolon,
    // A newline that comes between procedure type and a block in code
    // not following The One True Brace Style.
    $._non_1tbs_newline,
    $._keyword_as_identifier,
    $.identifier,
    $._single_double_quote,
    $._triple_double_quote,
    $._single_backtick,
    $._triple_backtick,
    $._rune_quote,
    $.string_content,
    $.escape_sequence,
    // keywords that may add a semicolon
    $.__kw_break,
    $.__kw_context,
    $.__kw_continue,
    $.__kw_fallthrough,
    $.__kw_or_break,
    $.__kw_or_continue,
    $.__kw_or_return,
    $.__kw_return,
    $.__kw_typeid,
    // keywords that do not add a semicolon
    $.__kw_asm,
    $.__kw_auto_cast,
    $.__kw_bit_field,
    $.__kw_bit_set,
    $.__kw_case,
    $.__kw_cast,
    $.__kw_defer,
    $.__kw_distinct,
    $.__kw_do,
    $.__kw_dynamic,
    $.__kw_else,
    $.__kw_enum,
    $.__kw_for,
    $.__kw_foreign,
    $.__kw_if,
    $.__kw_import,
    $.__kw_in,
    $.__kw_map,
    $.__kw_matrix,
    $.__kw_not_in,
    $.__kw_or_else,
    $.__kw_package,
    $.__kw_proc,
    $.__kw_struct,
    $.__kw_switch,
    $.__kw_transmute,
    $.__kw_union,
    $.__kw_using,
    $.__kw_when,
    $.__kw_where,
    // directives
    $.d_align, // call or integer (only in asm)
    $.d_align_stack, // simple
    $.d_all_or_none, // simple
    $.d_any_int, // simple
    $.d_assert, // call
    $.d_bounds_check, // simple
    $.d_branch_location, // simple
    $.d_by_ptr, // simple
    $.d_byte, // integers
    $.d_caller_expression, // simple or call
    $.d_caller_location, // simple
    $.d_clobber, // asm operand
    $.d_column_major, // simple
    $.d_config, // call
    $.d_const, // simple
    $.d_c_vararg, // simple
    $.d_defined, // call
    $.d_directory, // simple
    $.d_exists, // call
    $.d_file, // simple
    $.d_force_inline, // simple
    $.d_force_no_inline, // simple
    $.d_hash, // call
    $.d_line, // simple
    $.d_load, // call
    $.d_load_directory, // call
    $.d_load_hash, // call
    $.d_location, // call
    $.d_max_field_align, // call
    $.d_min_field_align, // call
    $.d_must_tail, // simple
    $.d_no_alias, // simple
    $.d_no_bounds_check, // simple
    $.d_no_broadcast, // simple
    $.d_no_init, // simple
    $.d_no_nil, // simple
    $.d_no_type_assert, // simple
    $.d_nop, // integer
    $.d_optional_allocator_error, // simple
    $.d_optional_ok, // simple
    $.d_packed, // simple
    $.d_panic, // call
    $.d_partial, // simple
    $.d_post, // asm memory operand
    $.d_pre, // asm memory operand
    $.d_preserve, // asm operand
    $.d_procedure, // simple
    $.d_pure, // simple
    $.d_raw_union, // simple
    $.d_reverse, // simple
    $.d_row_major, // simple
    $.d_shared_nil, // simple
    $.d_simd, // simple? #simd[N]T
    $.d_simple, // simple
    $.d_skip, // integer
    $.d_soa, // simple? #soa[N]T
    $.d_soa_split, // simple
    $.d_sparse, // simple? #sparse[Key]T
    $.d_subtype, // simple
    $.d_type, // simple
    $.d_type_assert, // simple
    $.d_unroll, // simple or call
    $.d_volatile, // simple
    // other terminals that may add a semicolon
    $.integer,
    $.float,
    $.imag,
    $.__t_question,
    $.__t_pointer,
    $.__t_closeparen,
    $.__t_closebracket,
    $.__t_closebrace,
    $.__t_not,
    $.__t_uninit, // this differs from Odin parser
    // other terminals that do not add a semicolon
    $.__t_add,
    $.__t_addeq,
    $.__t_and,
    $.__t_andeq,
    $.__t_andnot,
    $.__t_andnoteq,
    $.__t_arrowright,
    $.__t_at,
    $.__t_cmpand,
    $.__t_cmpandeq,
    $.__t_cmpeq,
    $.__t_cmpor,
    $.__t_cmporeq,
    $.__t_colon,
    $.__t_comma,
    $.__t_dollar,
    $.__t_ellipsis,
    $.__t_eq,
    $.file_tag,
    $.__t_gt,
    $.__t_gteq,
    $.__t_hash,
    $.__t_lt,
    $.__t_lteq,
    $.__t_mod,
    $.__t_modeq,
    $.__t_modmod,
    $.__t_modmodeq,
    $.__t_mul,
    $.__t_muleq,
    $.__t_mulmul,
    $.__t_noteq,
    $.__t_openbrace,
    $.__t_openbracket,
    $.__t_openparen,
    $.__t_or,
    $.__t_oreq,
    $.__t_period,
    $.__t_quo,
    $.__t_quoeq,
    $.__t_rangefull,
    $.__t_rangehalf,
    $.__t_semicolon,
    $.shebang,
    $.__t_shl,
    $.__t_shleq,
    $.__t_shr,
    $.__t_shreq,
    $.__t_sub,
    $.__t_subeq,
    $.__t_xor,
    $.__t_xoreq,
  ],

  extras : $ => [
    '\\\n',
    /[\s]/,
    $.comment,
  ],

  supertypes : $ => [
    $.operand,
    $.statement,
    $.expression,
    $.rhs_expression, // TODO: drop from supertypes, eventually
    $.lhs_expression, // TODO: drop from supertypes, eventually
    $.rhs_expression_cc, // TODO: drop from supertypes, eventually
    $.lhs_expression_cc, // TODO: drop from supertypes, eventually
    $.rhs_expression_cc_nie, // TODO: drop from supertypes, eventually
    $.lhs_expression_cc_nie, // TODO: drop from supertypes, eventually
    $.atom_expression,
    $.atom_expression_nlve, // TODO: drop from supertypes, eventually
    // TODO: add unary_expression, eventually
    $.rhs_unary_expression, // TODO: drop from supertypes, eventually
    $.lhs_unary_expression, // TODO: drop from supertypes, eventually
    $.rhs_unary_expression_cc, // TODO: drop from supertypes, eventually
    $.lhs_unary_expression_cc, // TODO: drop from supertypes, eventually
    $.type,
  ],

  conflicts : $ => [
    //    Unresolved conflict for symbol sequence:
    //
    //      package  identifier  •  _t_comma  …
    //
    //    Possible interpretations:
    //
    //      1:  package  (_identifier_list  identifier  •  _identifier_list_repeat1)
    //      2:  package  (operand  identifier)  •  _t_comma  …
    //
    [$.operand, $._identifier_list],
    //    Unresolved conflict for symbol sequence:
    //
    //      package  _kw_if  implicit_selector_expression  •  _kw_if  …
    //
    //    Possible interpretations:
    //
    //      1:  package  _kw_if  (lhs_unary_expression_cc  implicit_selector_expression)  •  _kw_if  …  (precedence: 'unary', associativity: Right)
    //      2:  package  _kw_if  (rhs_unary_expression_cc  implicit_selector_expression)  •  _kw_if  …  (precedence: 'unary', associativity: Right)
    //
    [$.lhs_unary_expression_cc, $.rhs_unary_expression_cc],
    //    Unresolved conflict for symbol sequence:
    //
    //      package  procedure_literal  _t_openparen  identifier  •  _t_closeparen  …
    //
    //    Possible interpretations:
    //
    //      1:  package  procedure_literal  _t_openparen  (_call_arg  identifier)  •  _t_closeparen  …
    //      2:  package  procedure_literal  _t_openparen  (operand  identifier)  •  _t_closeparen  …
    //
    [$.operand, $._call_arg],
    //    Unresolved conflict for symbol sequence:
    //
    //      package  identifier  •  _t_colon  …
    //
    //    Possible interpretations:
    //
    //      1:  package  (_identifier_list  identifier)  •  _t_colon  …
    //      2:  package  (label  identifier  •  _t_colon)
    //
    [$._identifier_list, $.label],
    //    Unresolved conflict for symbol sequence:
    //
    //      package  _kw_proc  _t_openparen  identifier  •  _t_comma  …
    //
    //    Possible interpretations:
    //
    //      1:  package  _kw_proc  _t_openparen  (_identifier_or_poly_type_field  identifier)  •  _t_comma  …
    //      2:  package  _kw_proc  _t_openparen  (type  identifier)  •  _t_comma  …
    //
    [$._obvious_type, $._identifier_or_poly_type],
    //    Unresolved conflict for symbol sequence:
    //
    //      package  _kw_struct  _t_openbrace  identifier  •  _t_comma  …
    //
    //    Possible interpretations:
    //
    //      1:  package  _kw_struct  _t_openbrace  (_identifier_list  identifier  •  _identifier_list_repeat1)
    //      2:  package  _kw_struct  _t_openbrace  (type  identifier)  •  _t_comma  …
    //
    [$._obvious_type, $._field_identifier_list],
    //    Unresolved conflict for symbol sequence:
    //
    //      package  _kw_return  _t_hash  _d_partial  _t_openparen  literal_value_atom_expression  •  _t_closeparen  …
    //
    //    Possible interpretations:
    //
    //      1:  package  _kw_return  _t_hash  _d_partial  _t_openparen  (atom_expression  literal_value_atom_expression)  •  _t_closeparen  …      (precedence: 'atom_expression')
    //      2:  package  _kw_return  _t_hash  _d_partial  _t_openparen  (_paren_literal_value  literal_value_atom_expression)  •  _t_closeparen  …
    //
    // I don't have a clear idea yet where does the first
    // interpretation come from. Possibly from
    // selector_atom_expression?
    [$._paren_literal_value, $.atom_expression],
    //    Unresolved conflict for symbol sequence:
    //
    //      package  _kw_return  _t_hash  _d_partial  _t_openparen  literal_value  •  _t_closeparen  …
    //
    //    Possible interpretations:
    //
    //      1:  package  _kw_return  _t_hash  _d_partial  _t_openparen  (_paren_literal_value  literal_value)  •  _t_closeparen  …
    //      2:  package  _kw_return  _t_hash  _d_partial  _t_openparen  (rhs_unary_expression  literal_value)  •  _t_closeparen  …  (precedence: 'unary', associativity: Right)
    //
    // Same shit as above, God I hate it.
    [$.rhs_unary_expression, $._paren_literal_value],
    //    Unresolved conflict for symbol sequence:
    //
    //      package  _t_openparen  call_atom_expression  •  _t_closeparen  …
    //
    //    Possible interpretations:
    //
    //      1:  package  _t_openparen  (_literal_type  call_atom_expression)  •  _t_closeparen  …
    //      2:  package  _t_openparen  (atom_expression  call_atom_expression)  •  _t_closeparen  …  (precedence: 'atom_expression')
    //
    [$.atom_expression, $._plain_literal_type],
    //    Unresolved conflict for symbol sequence:
    //
    //      package  _t_hash  d_column_major  •  identifier  …
    //
    //    Possible interpretations:
    //
    //      1:  package  _t_hash  (_literal_type_directive_name  d_column_major)  •  identifier  …
    //      2:  package  _t_hash  (_type_directive_name  d_column_major)  •  identifier  …
    //
    [$._literal_type_directive_name, $._type_directive_name],
    // TODO
    [$.operand, $._plain_literal_type],
    // TODO
    [$._literal_type, $.directive_with_literal_type],
  ],

  precedences : $ => [
    // for expressions
    [
      'unary',
      'binary',
    ],
    //
    //    Unresolved conflict for symbol sequence:
    //
    //      package  _kw_for  _t_semicolon  •  identifier  …
    //
    //    Possible interpretations:
    //
    //      1:  package  _kw_for  (for_init  _t_semicolon)  •  identifier  …
    //      2:  package  _kw_for  (for_post  _t_semicolon  •  simple_statement_nfs_nlv_nie)  (precedence: 0, associativity: Left)
    //
    [
      'for_init',
      'for_post',
    ],
    //    Unresolved conflict for symbol sequence:
    //
    //      package  directive_call  •  _implicit_semicolon  …
    //
    //    Possible interpretations:
    //
    //      1:  package  (call_directive_statement  directive_call  •  _statement_separator)
    //      2:  package  (operand  directive_call)  •  _implicit_semicolon  …
    //
    // Prefer the statement or procedure literal over the lone operand.
    [
      'procedure_literal',
      'call_statement',
      'operand',
    ],
    // For types:
    [
      'instantiated_package_type',
      'package_type',
      'instantiated_type',
      'obvious_type',
    ],
    // For directives:
    [
      'call_directive',
      'plain_directive',
    ],
    //    Unresolved conflict for symbol sequence:
    //
    //      package  _inline_directive_expression  •  _implicit_semicolon  …
    //
    //    Possible interpretations:
    //
    //      1:  package  (_inline_directive_statement  _inline_directive_expression  •  _statement_separator)
    //      2:  package  (atom_expression  _inline_directive_expression)  •  _implicit_semicolon  …
    //
    // We want a statement to have precedence in this case. Same for _must_tail_directive_statement.
    [
      'inline_statement',
      'atom_expression',
    ],
  ],

  rules : {
    source_file : $ => seq(
      optional($.shebang),
      repeat($.file_tag),
      $.package,
      repeat($.statement)
    ),

    package : $ => seq(
      $._kw_package,
      $.package_name,
      $._statement_separator,
    ),

    package_name : $ => $.identifier,

    //
    // krnowak: statements
    //

    statement : $ => choice(
      $.assign_statement,
      $.attribute_statement,
      $.block_statement,
      $.break_statement,
      $.const_declaration,
      $.continue_statement,
      $.defer_statement,
      $.directive_statement,
      $.fallthrough_statement,
      $.for_statement,
      $.foreign_block_declaration,
      $.foreign_import_declaration,
      $.if_statement,
      $.import_declaration,
      $.label_statement,
      $.return_statement,
      $.switch_statement,
      $.using_statement,
      $.var_declaration,
      $.when_statement,
      $.expression_statement,
      $._t_semicolon, // empty statement, basically
    ),

    // krnowak: assign statement

    assign_statement : $ => seq(
      $._assign_statement_nfs,
      $._statement_separator
    ),

    _assign_statement_nfs : $ => seq(
      alias($._lhs_expression_list, $.lhs_expressions),
      alias($._assign_operator, $.op),
      alias($._rhs_expression_list, $.rhs_expressions),
    ),

    _assign_statement_nfs_cc : $ => seq(
      alias($._lhs_expression_cc_list, $.lhs_expressions),
      alias($._assign_operator, $.op),
      alias($._rhs_expression_cc_list, $.rhs_expressions),
    ),

    _assign_statement_nfs_cc_nie : $ => seq(
      alias($._lhs_expression_cc_nie_list, $.lhs_expressions),
      alias($._assign_operator, $.op),
      alias($._rhs_expression_cc_nie_list, $.rhs_expressions),
    ),

    _assign_operator : $ => choice(
      $._t_addeq,
      $._t_andeq,
      $._t_andnoteq,
      $._t_cmpandeq,
      $._t_cmporeq,
      $._t_eq,
      $._t_modeq,
      $._t_modmodeq,
      $._t_muleq,
      $._t_oreq,
      $._t_quoeq,
      $._t_shleq,
      $._t_shreq,
      $._t_subeq,
      $._t_xoreq,
    ),

    // krnowak: attribute statement

    attribute_statement : $ => seq(
      $._t_at,
      $.attributes,
      $.statement,
    ),

    attributes : $ => choice(
      choice(
        alias($._simple_attribute_wrapper, $.attribute),
        seq(
          $._t_openparen,
          repeatCommaTrailing($, choice(
            alias($._simple_attribute_wrapper, $.attribute),
            alias($._attribute_with_value, $.attribute),
          )),
          $._t_closeparen,
        ),
      ),
    ),

    _simple_attribute_wrapper : $ => $.identifier,

    _attribute_with_value : $ => seq(
      $.identifier,
      $._t_eq,
      $._value,
    ),

    // krnowak: block statement

    block_statement : $ => seq(
      $._t_openbrace,
      // TODO: expr_level = 0
      repeat($.statement),
      $._t_closebrace,
    ),

    // krnowak: break statement

    break_statement : $ => seq(
      $._kw_break,
      optional($.identifier),
      $._statement_separator,
    ),

    // krnowak: const declaration

    const_declaration : $ => seq(
      $._const_declaration_nfs,
      $._statement_separator
    ),

    _const_declaration_nfs : $ => seq(
      alias($._identifier_list, $.names),
      $._t_colon,
      optional($.type),
      $._t_colon,
      alias($._rhs_expression_list, $.values)
    ),

    _const_declaration_nfs_cc : $ => seq(
      alias($._identifier_list, $.names),
      $._t_colon,
      optional($.type),
      $._t_colon,
      alias($._rhs_expression_cc_list, $.values)
    ),

    // krnowak: continue statement

    continue_statement : $ => seq(
      $._kw_continue,
      optional($.identifier),
      $._statement_separator,
    ),

    // krnowak: defer statement

    defer_statement : $ => seq(
      $._kw_defer,
      $.statement,
    ),

    // krnowak: directive statement

    directive_statement : $ => choice(
      $._statement_directive_statement, // ends with a closing brace, $.statement, $.do_statement or $._statement_separator
      $._unroll_for_directive_statement, // ends with a closing brace or $.do_statement
      $._partial_switch_directive_statement, // ends with a closing brace
      $._reverse_for_directive_statement, // ends with a closing brace or $.do_statement
      $._call_directive_statement, // ends with $._statement_separator
      $._inline_directive_statement, // ends with $._statement_separator
      $._must_tail_directive_statement, // ends with $._statement_separator
    ),

    _statement_directive_statement : $ => seq(
      alias($._statement_directive, $.directive),
      choice(
        $.block_statement,
        $.if_statement,
        $.when_statement,
        $.for_statement,
        $._unroll_for_directive_statement,
        $.switch_statement,
        $.return_statement,
        $.defer_statement,
        $.assign_statement,
        $.var_declaration,
        $.label_statement,
      ),
    ),

    _statement_directive : $ => seq(
      $._t_hash,
      $._statement_directive_name,
    ),

    _statement_directive_name : $ => choice(
      $.d_bounds_check,
      $.d_no_bounds_check,
      $.d_no_type_assert,
      $.d_type_assert,
    ),

    _unroll_for_directive_statement : $ => seq(
      alias($._unroll_directive, $.directive),
      $.for_statement,
    ),

    _unroll_directive : $ => seq(
      $._t_hash,
      $.d_unroll,
      optional(alias($._unroll_directive_args, $.args)),
    ),

    _unroll_directive_args : $ => seq(
      $._t_openparen,
      $._value_element_list,
      $._t_closeparen,
    ),

    _partial_switch_directive_statement : $ => seq(
      alias($._partial_directive, $.directive),
      choice(
        $._labeled_switch_statement,
        $.switch_statement,
      ),
    ),

    _partial_directive : $ => seq(
      $._t_hash,
      $.d_partial,
    ),

    _reverse_for_directive_statement : $ => seq(
      alias($._reverse_directive, $.directive),
      choice(
        $._labeled_for_statement,
        $.for_statement,
      ),
    ),

    _reverse_directive : $ => seq(
      $._t_hash,
      $.d_reverse,
    ),

    _call_directive_statement : $ => prec('call_statement', seq(
      $._directive_call,
      $._statement_separator,
    )),

    _inline_directive_statement : $ => prec('inline_statement', seq(
      $._inline_directive_expression,
      $._statement_separator,
    )),

    _inline_directive_expression : $ => seq(
      alias($._inline_directive, $.directive),
      $.rhs_unary_expression,
    ),

    _inline_directive : $ => seq(
      $._t_hash,
      $._inline_directive_name,
    ),

    _inline_directive_name : $ => choice(
      $.d_force_inline,
      $.d_force_no_inline,
    ),

    _must_tail_directive_statement : $ => prec('inline_statement', seq(
      $._must_tail_directive_expression,
      $._statement_separator,
    )),

    _must_tail_directive_expression : $ => seq(
      alias($._must_tail_directive, $.directive),
      $.rhs_unary_expression,
    ),

    _must_tail_directive : $ => seq(
      $._t_hash,
      $.d_must_tail,
    ),

    _inline_directive_expression_nlve : $ => seq(
      alias($._inline_directive, $.directive),
      $.rhs_unary_expression_cc,
    ),

    _must_tail_directive_expression_nlve : $ => seq(
      alias($._must_tail_directive, $.directive),
      $.rhs_unary_expression_cc,
    ),

    // krnowak: fallthrough statement

    fallthrough_statement : $ => seq(
      $._kw_fallthrough,
      $._statement_separator,
    ),

    // krnowak: for statement

    // for {…} - forever loop
    // for ;; {…} - forever loop
    // for a in range - range-based for loop
    // for cond {…} - "while" loop
    // c-like loops:
    // for ; cond; {…}
    // for init; cond {…}
    // for init; cond; {…}
    // for init; cond; post {…}
    // for ; cond; post {…}
    for_statement : $ => seq(
      $._kw_for,
      optional($._for_init),
      choice(
        seq(
          // TODO: expr_level -1
          optional(alias($.simple_statement_nfs_cc_nie, $.for_cond)),
          optional($._for_post),
        ),
        // TODO: expr_level -1
        alias($.in_statement_nfs_cc_nie, $.for_range),
      ),
      $._typical_block,
    ),

    _typical_block : $ => choice(
      $.block_statement,
      $.do_statement,
    ),

    _for_init : $ => prec('for_init', seq(
      // TODO: expr_level -1
      optional(alias($.simple_statement_nfs_cc_nie, $.for_init)),
      $._t_semicolon,
    )),

    // TODO: the precedence and associativity is here only because the
    // grammar currently allows literal values lhs expressions in
    // simple statements, whereas in Odin literal values are only
    // allowed in rhs expressions.
    _for_post : $ => prec('for_post', seq(
      $._t_semicolon,
      optional(alias($.simple_statement_nfs_cc_nie, $.for_post)),
    )),

    // krnowak: foreign block declaration

    foreign_block_declaration : $ => seq(
      $._kw_foreign,
      optional($.identifier),
      //optional($._implicit_semicolon),
      $.block_statement,
      //$._t_openbrace,
      //repeat(choice(
      //  $.const_declaration,
      //  $.var_declaration,
      //  $.when_statement,
      //)),
      //$._t_closebrace,
      $._statement_separator,
    ),

    // krnowak: foreign import declaration

    foreign_import_declaration : $ => seq(
      $._kw_foreign,
      $._kw_import,
      optional($.identifier),
      alias($._foreign_import_paths, $.paths),
      $._statement_separator,
    ),

    _foreign_import_paths : $ => choice(
      seq(
        $._t_openbrace,
        $._rhs_expression_list_trailing,
        $._t_closebrace,
      ),
      $.string,
    ),

    // krnowak: if statement

    // Right associativity set because of issues with assigning the
    // else clause (inner if vs outer if).
    //
    //    Unresolved conflict for symbol sequence:
    //
    //      package  _kw_if  rhs_expression  _kw_do  _kw_if  rhs_expression  block_statement  •  _kw_else  …
    //
    //    Possible interpretations:
    //
    //      1:  package  _kw_if  rhs_expression  _kw_do  (if_statement  _kw_if  rhs_expression  block_statement  •  _kw_else  block_statement)
    //      2:  package  _kw_if  rhs_expression  _kw_do  (if_statement  _kw_if  rhs_expression  block_statement  •  _kw_else  do_statement)
    //      3:  package  _kw_if  rhs_expression  _kw_do  (if_statement  _kw_if  rhs_expression  block_statement  •  _kw_else  if_statement)
    //      4:  package  _kw_if  rhs_expression  _kw_do  (if_statement  _kw_if  rhs_expression  block_statement)  •  _kw_else  …
    //
    if_statement : $ => prec.right(seq(
      $._kw_if,
      // TODO: expr_level -1
      // TODO: allow_in_expr = true
      optional($._if_init),
      // TODO: expr_level -1
      alias($.rhs_expression_cc, $.if_cond),
      $._typical_block,
      //optional($._implicit_semicolon),
      optional(alias($._if_statement_else_part, $.else)),
    )),

    _if_init : $ => seq(
      // but "in" or "not_in" not allowed in the statement itself
      optional(
        alias($.simple_statement_nfs_cc, $.if_init),
      ),
      $._t_semicolon,
    ),

    _if_statement_else_part : $ => seq(
      $._kw_else,
      choice(
        $.if_statement,
        $.block_statement,
        $.do_statement,
      ),
    ),

    // krnowak: import declaration

    import_declaration : $ => seq(
      $._kw_import,
      optional($.package_name),
      $.string,
      $._statement_separator,
    ),

    // krnowak: label statement

    label_statement : $ => choice(
      $._labeled_partial_switch_directive_statement,
      $._labeled_reverse_for_directive_statement,
      $._labeled_unroll_for_directive_statement,
      $._labeled_switch_statement,
      $._labeled_for_statement,
      $._labeled_block_statement,
      $._labeled_if_statement,
    ),

    label : $ => seq(
      $.identifier,
      $._t_colon,
    ),

    _labeled_partial_switch_directive_statement : $ => seq(
      $.label,
      $._partial_switch_directive_statement,
    ),

    _labeled_reverse_for_directive_statement : $ => seq(
      $.label,
      $._reverse_for_directive_statement,
    ),

    _labeled_unroll_for_directive_statement : $ => seq(
      $.label,
      $._unroll_for_directive_statement,
    ),

    _labeled_switch_statement : $ => seq(
      $.label,
      $.switch_statement,
    ),

    _labeled_for_statement : $ => seq(
      $.label,
      $.for_statement,
    ),

    _labeled_block_statement : $ => seq(
      $.label,
      $.block_statement,
    ),

    _labeled_if_statement : $ => seq(
      $.label,
      $.if_statement,
    ),

    // krnowak: return statement

    return_statement : $ => seq(
      $._kw_return,
      optional($._rhs_expression_list_trailing),
      $._statement_separator,
    ),

    // krnowak: switch statement

    switch_statement : $ => seq(
      $._kw_switch,
      optional($._switch_control),
      //optional($._implicit_semicolon),
      $._t_openbrace,
      optional(alias($._case_clauses, $.clauses)),
      $._t_closebrace,
    ),

    _case_clauses : $ => repeat1(alias($._case_clause, $.clause)),

    _switch_control : $ => choice(
      alias($._type_switch_control, $.control),
      $._init_tag_switch_control,
      $._init_only_switch_control,
      // tag only switch control
      // switch tag {…}
      // TODO: expr_level -1
      alias($.simple_statement_nfs_cc_nie, $.control),
    ),

    // switch v in value {…}
    // TODO: expr_level -1
    _type_switch_control : $ => alias($.in_statement_nfs_cc_nie, $.in_expression),

    // switch init; tag {…}
    // TODO: expr_level -1
    _init_tag_switch_control : $ => seq(
      alias($.simple_statement_nfs_cc_nie, $.init),
      $._t_semicolon,
      alias($.simple_statement_nfs_cc_nie, $.control),
    ),

    // switch init; {…}
    // TODO: expr_level -1
    _init_only_switch_control : $ => seq(
      alias($.simple_statement_nfs_cc_nie, $.init),
      $._t_semicolon,
    ),

    _case_clause : $ => seq(
      $._kw_case,
      // TODO: allow_range = !is_type_switch, but we will allow it anyway
      // TODO: allow_in_expr = !is_type_switch, but we will allow it anyway
      optional(alias($._rhs_expression_list, $.clause_list)),
      $._t_colon,
      optional(alias($._case_statements, $.statements)),
    ),

    _case_statements : $ => repeat1($.statement),

    // krnowak: using statement

    using_statement : $ => seq(
      $._kw_using,
      choice(
        $._lhs_expression_list,
        alias($._var_declaration_nfs, $.var_declaration),
      ),
      $._statement_separator,
    ),

    // krnowak: var declaration

    var_declaration : $ => seq(
      $._var_declaration_nfs,
      $._statement_separator,
    ),

    _var_declaration_nfs : $ => seq(
      alias($._identifier_list, $.names),
      $._t_colon,
      choice(
        $.type,
        seq(
          optional($.type),
          $._t_eq,
          alias($._rhs_expression_list, $.values),
        ),
      ),
    ),

    _var_declaration_nfs_cc : $ => seq(
      alias($._identifier_list, $.names),
      $._t_colon,
      choice(
        $.type,
        seq(
          optional($.type),
          $._t_eq,
          alias($._rhs_expression_cc_list, $.values),
        ),
      ),
    ),

    // krnowak: when statement

    when_statement : $ => prec.right(seq(
      $._kw_when,
      // TODO: expr level -1
      // TODO: allow_in_expr = true
      alias($.rhs_expression_cc, $.when_cond),
      $._typical_block,
      //optional($._implicit_semicolon),
      optional(alias($._when_else_part, $.else)),
    )),

    _when_else_part : $ => seq(
      $._kw_else,
      choice(
        $.when_statement,
        $.block_statement,
        $.do_statement,
      ),
    ),

    // krnowak: expression statement

    expression_statement : $ => seq(
      $.lhs_expression,
      $._statement_separator,
    ),

    // krnowak: statement helpers

    in_statement_nfs_cc_nie : $ => seq(
      alias($._lhs_expression_cc_nie_list, $.elements),
      $._kw_in,
      // TODO: allow_range = true
      $.rhs_expression_cc_nie,
    ),

    do_statement : $ => seq(
      $._kw_do,
      // TODO: expr_level = 0
      $.statement,
    ),

    simple_statement_nfs_cc : $ => choice(
      alias($._assign_statement_nfs_cc, $.assign_statement),
      alias($._const_declaration_nfs_cc, $.const_declaration),
      alias($._var_declaration_nfs_cc, $.var_declaration),
      $.lhs_expression_cc, // expression_statement_nfs_cc
    ),

    simple_statement_nfs_cc_nie : $ => choice(
      alias($._assign_statement_nfs_cc_nie, $.assign_statement),
      alias($._const_declaration_nfs_cc, $.const_declaration),
      alias($._var_declaration_nfs_cc, $.var_declaration),
      $.lhs_expression_cc_nie, // expression_statement_nfs_cc_nie
    ),

    //
    // krnowak: expressions
    //

    // dummy, unused, mostly so it exists for supertypes, so I can
    // also use expression as alias
    expression : $ => seq(),

    lhs_expression : $ => choice(
      $.lhs_unary_expression,
      alias($.lhs_binary_expression, $.binary_expression),
      $._lhs_ternary_expression,
    ),

    rhs_expression : $ => choice(
      $.rhs_unary_expression,
      alias($.rhs_binary_expression, $.binary_expression),
      $._rhs_ternary_expression,
    ),

    lhs_expression_cc : $ => choice(
      $.lhs_unary_expression_cc,
      alias($.lhs_binary_expression_cc, $.binary_expression),
      $._lhs_ternary_expression_cc,
    ),

    rhs_expression_cc : $ => choice(
      $.rhs_unary_expression_cc,
      alias($.rhs_binary_expression_cc, $.binary_expression),
      $._rhs_ternary_expression_cc,
    ),

    lhs_expression_cc_nie : $ => choice(
      $.lhs_unary_expression_cc,
      alias($.lhs_binary_expression_cc_nie, $.binary_expression),
      $._lhs_ternary_expression_cc_nie,
    ),

    rhs_expression_cc_nie : $ => choice(
      $.rhs_unary_expression_cc,
      alias($.rhs_binary_expression_cc_nie, $.binary_expression),
      $._rhs_ternary_expression_cc_nie,
    ),

    // ternary expressions

    _lhs_ternary_expression : $ => choice(
      alias($._lhs_ternary_if_expression, $.ternary_if_expression),
      alias($._lhs_ternary_c_expression, $.ternary_c_expression),
      alias($._lhs_ternary_when_expression, $.ternary_when_expression),
    ),

    _lhs_ternary_if_expression : $ => prec.right(seq(
      alias($.lhs_expression, $.on_true),
      $._kw_if,
      alias($.lhs_expression, $.cond),
      $._kw_else,
      alias($.lhs_expression, $.on_false),
    )),

    _lhs_ternary_c_expression : $ => prec.right(seq(
      alias($.lhs_expression, $.cond),
      $._t_question,
      alias($.lhs_expression, $.on_true),
      $._t_colon,
      alias($.lhs_expression, $.on_false),
    )),

    _lhs_ternary_when_expression : $ => prec.right(seq(
      alias($.lhs_expression, $.on_true),
      $._kw_when,
      alias($.lhs_expression, $.cond),
      $._kw_else,
      alias($.lhs_expression, $.on_false),
    )),

    _rhs_ternary_expression : $ => choice(
      alias($._rhs_ternary_if_expression, $.ternary_if_expression),
      alias($._rhs_ternary_c_expression, $.ternary_c_expression),
      alias($._rhs_ternary_when_expression, $.ternary_when_expression),
    ),

    _rhs_ternary_if_expression : $ => prec.right(seq(
      alias($.rhs_expression, $.on_true),
      $._kw_if,
      alias($.rhs_expression, $.cond),
      $._kw_else,
      alias($.rhs_expression, $.on_false),
    )),

    _rhs_ternary_c_expression : $ => prec.right(seq(
      alias($.rhs_expression, $.cond),
      $._t_question,
      alias($.rhs_expression, $.on_true),
      $._t_colon,
      alias($.rhs_expression, $.on_false),
    )),

    _rhs_ternary_when_expression : $ => prec.right(seq(
      alias($.rhs_expression, $.on_true),
      $._kw_when,
      alias($.rhs_expression, $.cond),
      $._kw_else,
      alias($.rhs_expression, $.on_false),
    )),

    _lhs_ternary_expression_cc : $ => choice(
      alias($._lhs_ternary_if_expression_cc, $.ternary_if_expression),
      alias($._lhs_ternary_c_expression_cc, $.ternary_c_expression),
      alias($._lhs_ternary_when_expression_cc, $.ternary_when_expression),
    ),

    _lhs_ternary_if_expression_cc : $ => prec.right(seq(
      alias($.lhs_expression_cc, $.on_true),
      $._kw_if,
      alias($.lhs_expression_cc, $.cond),
      $._kw_else,
      alias($.lhs_expression_cc, $.on_false),
    )),

    _lhs_ternary_c_expression_cc : $ => prec.right(seq(
      alias($.lhs_expression_cc, $.cond),
      $._t_question,
      alias($.lhs_expression_cc, $.on_true),
      $._t_colon,
      alias($.lhs_expression_cc, $.on_false),
    )),

    _lhs_ternary_when_expression_cc : $ => prec.right(seq(
      alias($.lhs_expression_cc, $.on_true),
      $._kw_when,
      alias($.lhs_expression_cc, $.cond),
      $._kw_else,
      alias($.lhs_expression_cc, $.on_false),
    )),

    _rhs_ternary_expression_cc : $ => choice(
      alias($._rhs_ternary_if_expression_cc, $.ternary_if_expression),
      alias($._rhs_ternary_c_expression_cc, $.ternary_c_expression),
      alias($._rhs_ternary_when_expression_cc, $.ternary_when_expression),
    ),

    _rhs_ternary_if_expression_cc : $ => prec.right(seq(
      alias($.rhs_expression_cc, $.on_true),
      $._kw_if,
      alias($.rhs_expression_cc, $.cond),
      $._kw_else,
      alias($.rhs_expression_cc, $.on_false),
    )),

    _rhs_ternary_c_expression_cc : $ => prec.right(seq(
      alias($.rhs_expression_cc, $.cond),
      $._t_question,
      alias($.rhs_expression_cc, $.on_true),
      $._t_colon,
      alias($.rhs_expression_cc, $.on_false),
    )),

    _rhs_ternary_when_expression_cc : $ => prec.right(seq(
      alias($.rhs_expression_cc, $.on_true),
      $._kw_when,
      alias($.rhs_expression_cc, $.cond),
      $._kw_else,
      alias($.rhs_expression_cc, $.on_false),
    )),

    _lhs_ternary_expression_cc_nie : $ => choice(
      alias($._lhs_ternary_if_expression_cc_nie, $.ternary_if_expression),
      alias($._lhs_ternary_c_expression_cc_nie, $.ternary_c_expression),
      alias($._lhs_ternary_when_expression_cc_nie, $.ternary_when_expression),
    ),

    _lhs_ternary_if_expression_cc_nie : $ => prec.right(seq(
      alias($.lhs_expression_cc_nie, $.on_true),
      $._kw_if,
      alias($.lhs_expression_cc_nie, $.cond),
      $._kw_else,
      alias($.lhs_expression_cc_nie, $.on_false),
    )),

    _lhs_ternary_c_expression_cc_nie : $ => prec.right(seq(
      alias($.lhs_expression_cc_nie, $.cond),
      $._t_question,
      alias($.lhs_expression_cc_nie, $.on_true),
      $._t_colon,
      alias($.lhs_expression_cc_nie, $.on_false),
    )),

    _lhs_ternary_when_expression_cc_nie : $ => prec.right(seq(
      alias($.lhs_expression_cc_nie, $.on_true),
      $._kw_when,
      alias($.lhs_expression_cc_nie, $.cond),
      $._kw_else,
      alias($.lhs_expression_cc_nie, $.on_false),
    )),

    _rhs_ternary_expression_cc_nie : $ => choice(
      alias($._rhs_ternary_if_expression_cc_nie, $.ternary_if_expression),
      alias($._rhs_ternary_c_expression_cc_nie, $.ternary_c_expression),
      alias($._rhs_ternary_when_expression_cc_nie, $.ternary_when_expression),
    ),

    _rhs_ternary_if_expression_cc_nie : $ => prec.right(seq(
      alias($.rhs_expression_cc_nie, $.on_true),
      $._kw_if,
      alias($.rhs_expression_cc_nie, $.cond),
      $._kw_else,
      alias($.rhs_expression_cc_nie, $.on_false),
    )),

    _rhs_ternary_c_expression_cc_nie : $ => prec.right(seq(
      alias($.rhs_expression_cc_nie, $.cond),
      $._t_question,
      alias($.rhs_expression_cc_nie, $.on_true),
      $._t_colon,
      alias($.rhs_expression_cc_nie, $.on_false),
    )),

    _rhs_ternary_when_expression_cc_nie : $ => prec.right(seq(
      alias($.rhs_expression_cc_nie, $.on_true),
      $._kw_when,
      alias($.rhs_expression_cc_nie, $.cond),
      $._kw_else,
      alias($.rhs_expression_cc_nie, $.on_false),
    )),

    // binary expressions

    lhs_binary_expression : $ => {
      return choice(...binOpPrecs($, ALL_OPERATORS).map(([an_op, a_prec]) => {
        return prec.left(a_prec, seq(
          $.lhs_expression,
          alias(an_op, $.op),
          $.rhs_expression,
        ));
      }));
    },

    rhs_binary_expression : $ => {
      return choice(...binOpPrecs($, ALL_OPERATORS).map(([an_op, a_prec]) => {
        return prec.left(a_prec, seq(
          $.rhs_expression,
          alias(an_op, $.op),
          $.rhs_expression,
        ));
      }));
    },

    lhs_binary_expression_cc : $ => {
      return choice(...binOpPrecs($, ALL_OPERATORS).map(([an_op, a_prec]) => {
        return prec.left(a_prec, seq(
          $.lhs_expression_cc,
          alias(an_op, $.op),
          $.rhs_expression_cc,
        ));
      }));
    },

    rhs_binary_expression_cc : $ => {
      return choice(...binOpPrecs($, ALL_OPERATORS).map(([an_op, a_prec]) => {
        return prec.left(a_prec, seq(
          $.rhs_expression_cc,
          alias(an_op, $.op),
          $.rhs_expression_cc,
        ));
      }));
    },

    lhs_binary_expression_cc_nie : $ => {
      return choice(...binOpPrecs($, NO_IN_OPERATORS).map(([an_op, a_prec]) => {
        return prec.left(a_prec, seq(
          $.lhs_expression_cc_nie,
          alias(an_op, $.op),
          $.rhs_expression_cc_nie,
        ));
      }));
    },

    rhs_binary_expression_cc_nie : $ => {
      return choice(...binOpPrecs($, NO_IN_OPERATORS).map(([an_op, a_prec]) => {
        return prec.left(a_prec, seq(
          $.rhs_expression_cc_nie,
          alias(an_op, $.op),
          $.rhs_expression_cc_nie,
        ));
      }));
    },

    // unary expressions

    lhs_unary_expression : $ => prec.right('unary', choice(
      alias($.lhs_cast_expression, $.cast_expression),
      alias($.lhs_transmute_expression, $.transmute_expression),
      alias($.lhs_auto_cast_expression, $.auto_cast_expression),
      alias($.lhs_prefix_unary_expression, $.unary_expression),
      $.implicit_selector_expression,
      $.atom_expression,
    )),

    rhs_unary_expression : $ => prec.right('unary', choice(
      alias($.rhs_cast_expression, $.cast_expression),
      alias($.rhs_transmute_expression, $.transmute_expression),
      alias($.rhs_auto_cast_expression, $.auto_cast_expression),
      alias($.rhs_prefix_unary_expression, $.unary_expression),
      $.implicit_selector_expression,
      $.atom_expression,
      $.literal_value,
      $.partial_directive_literal_value,
    )),

    lhs_unary_expression_cc : $ => prec.right('unary', choice(
      alias($.lhs_cast_expression_cc, $.cast_expression),
      alias($.lhs_transmute_expression_cc, $.transmute_expression),
      alias($.lhs_auto_cast_expression_cc, $.auto_cast_expression),
      alias($.lhs_prefix_unary_expression_cc, $.unary_expression),
      $.implicit_selector_expression,
      $.atom_expression_nlve,
    )),

    rhs_unary_expression_cc : $ => prec.right('unary', choice(
      alias($.rhs_cast_expression_cc, $.cast_expression),
      alias($.rhs_transmute_expression_cc, $.transmute_expression),
      alias($.rhs_auto_cast_expression_cc, $.auto_cast_expression),
      alias($.rhs_prefix_unary_expression_cc, $.unary_expression),
      $.implicit_selector_expression,
      $.atom_expression_nlve,
      $.literal_value,
      $._partial_directive_literal_value_nlve,
    )),

    // TODO: move to unary expression helpers
    partial_directive_literal_value : $ => seq(
      alias($._partial_directive, $.directive),
      $._paren_literal_value,
    ),

    // TODO: move to unary expression helpers
    _partial_directive_literal_value_nlve : $ => alias($.__partial_directive_literal_value_nlve, $.partial_directive_literal_value),

    // TODO: move to unary expression helpers
    __partial_directive_literal_value_nlve : $ => seq(
      alias($._partial_directive, $.directive),
      $._paren_literal_value_nlve,
    ),

    // TODO: move to unary expression helpers
    _paren_literal_value : $ => choice(
      $._paren_in_paren_literal_value,
      $.literal_value,
      $.literal_value_atom_expression,
    ),

    // TODO: move to unary expression helpers
    _paren_literal_value_nlve : $ => choice(
      $._paren_in_paren_literal_value,
      $.literal_value,
    ),

    _paren_in_paren_literal_value : $ => seq(
      $._t_openparen,
      $._paren_literal_value,
      $._t_closeparen,
    ),

    // krnowak: unary cast expressions

    lhs_cast_expression : $ => seq(
      $._cast_part,
      $.lhs_unary_expression,
    ),

    rhs_cast_expression : $ => seq(
      $._cast_part,
      $.rhs_unary_expression,
    ),

    lhs_cast_expression_cc : $ => seq(
      $._cast_part,
      $.lhs_unary_expression_cc,
    ),

    rhs_cast_expression_cc : $ => seq(
      $._cast_part,
      $.rhs_unary_expression_cc,
    ),

    // TODO: move to unary expression helpers
    _cast_part : $ => seq(
      $._kw_cast,
      $._t_openparen,
      $._type_maybe_in_parentheses,
      $._t_closeparen,
    ),

    // krnowak: unary transmute expressions

    lhs_transmute_expression : $ => seq(
      $._transmute_part,
      $.lhs_unary_expression,
    ),

    rhs_transmute_expression : $ => seq(
      $._transmute_part,
      $.rhs_unary_expression,
    ),

    lhs_transmute_expression_cc : $ => seq(
      $._transmute_part,
      $.lhs_unary_expression_cc,
    ),

    rhs_transmute_expression_cc : $ => seq(
      $._transmute_part,
      $.rhs_unary_expression_cc,
    ),

    // TODO: move to unary expression helpers
    _transmute_part : $ => seq(
      $._kw_transmute,
      $._t_openparen,
      $._type_maybe_in_parentheses,
      $._t_closeparen,
    ),

    // krnowak: unary auto_cast expressions

    lhs_auto_cast_expression : $ => seq(
      $._kw_auto_cast,
      $.lhs_unary_expression,
    ),

    rhs_auto_cast_expression : $ => seq(
      $._kw_auto_cast,
      $.rhs_unary_expression,
    ),

    lhs_auto_cast_expression_cc : $ => seq(
      $._kw_auto_cast,
      $.lhs_unary_expression_cc,
    ),

    rhs_auto_cast_expression_cc : $ => seq(
      $._kw_auto_cast,
      $.rhs_unary_expression_cc,
    ),

    // krnowak: unary prefix expressions

    lhs_prefix_unary_expression : $ => seq(
      alias($._unary_prefix_operator, $.op),
      $.lhs_unary_expression,
    ),

    rhs_prefix_unary_expression : $ => seq(
      alias($._unary_prefix_operator, $.op),
      $.rhs_unary_expression,
    ),

    lhs_prefix_unary_expression_cc : $ => seq(
      alias($._unary_prefix_operator, $.op),
      $.lhs_unary_expression_cc,
    ),

    rhs_prefix_unary_expression_cc : $ => seq(
      alias($._unary_prefix_operator, $.op),
      $.rhs_unary_expression_cc,
    ),

    // TODO: move to unary expression helpers
    _unary_prefix_operator : $ => choice(
      $._t_add,
      $._t_sub,
      $._t_xor,
      $._t_and,
      $._t_mulmul,
      seq($._t_not, optional($._implicit_semicolon)),
    ),

    // krnowak: unary implicit selector expressions

    implicit_selector_expression : $ => seq(
      $._t_period,
      $.identifier,
    ),

    // krnowak: atom expressions

    atom_expression : $ => prec('atom_expression', choice(
      $.operand,
      alias($._inline_directive_expression, $.inline_directive),
      alias($._must_tail_directive_expression, $.must_tail_directive),
      $.call_atom_expression,
      $.selector_atom_expression,
      $.type_assertion_atom_expression,
      $.type_inference_atom_expression,
      $.call_selector_atom_expression,
      $.slice_index_atom_expression,
      $.matrix_index_atom_expression,
      $.slice_atom_expression,
      $.dereference_atom_expression,
      $.or_return_atom_expression,
      $.or_continue_atom_expression,
      $.or_break_atom_expression,
      $.literal_value_atom_expression,
    )),

    atom_expression_nlve : $ => prec('atom_expression', choice(
      $.operand,
      alias($._inline_directive_expression_nlve, $.inline_directive),
      alias($._must_tail_directive_expression_nlve, $.must_tail_directive),
      $._call_atom_expression_nlve,
      $._selector_atom_expression_nlve,
      $._type_assertion_atom_expression_nlve,
      $._type_inference_atom_expression_nlve,
      $._call_selector_atom_expression_nlve,
      $._slice_index_atom_expression_nlve,
      $._matrix_index_atom_expression_nlve,
      $._slice_atom_expression_nlve,
      $._dereference_atom_expression_nlve,
      $._or_return_atom_expression_nlve,
      $._or_continue_atom_expression_nlve,
      $._or_break_atom_expression_nlve,
    )),

    // operands

    operand : $ => prec('operand', choice(
      $.identifier,
      alias($._kw_context, $.context),
      alias($._t_uninit, $.uninit),
      $._number,
      $.rune,
      $.string,
      $.parentheses_expression,
      $.distinct_type,
      alias($._just_directive, $.directive),
      $._directive_call,
      $.procedure_literal,
      $.procedure_group,
      // TODO: should this be just $.type? the problem is trying to
      // differentiate the identifier as a variable or type
      $.directive_with_type,
      $.procedure_type,
      $.poly_type,
      $.pointer_type,
      $._slicelike_type,
      $.map_type,
      $.matrix_type,
      $.bit_field_type,
      $.enum_type,
      $.bit_set_type,
      $.struct_type,
      $.union_type,
      $.asm_group,
      $.asm_template,
    )),

    parentheses_expression : $ => seq(
      $._t_openparen,
      // expr_level > 0
      $.rhs_expression,
      $._t_closeparen,
    ),

    distinct_type : $ => seq(
      $._kw_distinct,
      $._type_maybe_in_parentheses,
    ),

    directive_with_type : $ => seq(
      alias($._type_directive, $.directive),
      $._type_maybe_in_parentheses,
    ),

    _type_directive : $ => seq(
      $._t_hash,
      $._type_directive_name,
    ),

    _type_directive_name : $ => choice(
      $.d_type,
      $.d_column_major,
      $.d_row_major,
      $.d_simd,
      $.d_soa,
      $.d_sparse,
    ),

    _just_directive : $ => seq(
      $._t_hash,
      $._no_arg_directive_name,
    ),

    _no_arg_directive_name : $ => prec('plain_directive', choice(
      $.d_branch_location,
      $.d_caller_expression,
      $.d_caller_location,
      $.d_directory,
      $.d_file,
      $.d_line,
      $.d_procedure,
    )),

    _directive_call : $ => seq(
      alias($._call_directive, $.directive),
    ),

    _call_directive : $ => seq(
      $._t_hash,
      $._call_directive_name,
      alias($._call_paren_part, $.args),
    ),

    _call_directive_name : $ => prec('call_directive', choice(
      $.d_assert,
      $.d_caller_expression,
      $.d_config,
      $.d_defined,
      $.d_exists,
      $.d_hash,
      $.d_load,
      $.d_load_directory,
      $.d_load_hash,
      $.d_location,
      $.d_panic,
    )),

    procedure_literal : $ => prec('procedure_literal', seq(
      $.procedure_type,
      optional($._non_1tbs_newline),
      optional($.where_clauses),
      repeat(alias($._procedure_trailing_directive, $.directive)),
      //optional($._implicit_semicolon),
      choice(
        alias($._t_uninit, $.uninit),
        $.block_statement,
      ),
    )),

    // TODO: move to operator helpers
    where_clauses : $ => seq(
      $._kw_where,
      // TODO: expr_level -1
      $._rhs_expression_cc_list,
    ),

    // TODO: move to operator helpers
    _procedure_trailing_directive : $ => seq(
      $._t_hash,
      $._procedure_trailing_directive_name,
    ),

    _procedure_trailing_directive_name : $ => choice(
      $.d_optional_ok,
      $.d_optional_allocator_error,
      $.d_bounds_check,
      $.d_no_bounds_check,
      $.d_type_assert,
      $.d_no_type_assert,
    ),

    // right associative so it hoards the procedure results part
    // instead of stopping at -> token, so the token and followup part
    // becomes call select atom expression.
    procedure_type : $ => prec.right(seq(
      $._kw_proc,
      optional(alias($.string, $.calling_convention)),
      alias($._procedure_parameters, $.parameters),
      optional($.procedure_results),
      //optional($._implicit_semicolon),
    )),

    _procedure_parameters : $ => seq(
      $._t_openparen,
      optional($._procedure_field_list),
      $._t_closeparen,
    ),

    // TODO: move to operator helpers
    _procedure_field_list : $ => choice(
      $._type_procedure_field_list,
      $._name_procedure_field_list,
    ),

    // TODO: move to operator helpers
    _type_procedure_field_list : $ => repeatComma1Trailing($, alias($._type_procedure_field, $.field)),

    _name_procedure_field_list : $ => repeatComma1Trailing($, alias($._procedure_parameter_pack, $.field)),

    _type_procedure_field : $ => seq(
      optional($.field_prefixes),
      // Variadic type is normally only acceptable for the last
      // parameter, but accepting it for any parameter makes it a
      // slightly simpler grammar.
      choice(
        $.variadic_type,
        $._type_maybe_in_parentheses,
      ),
    ),

    // TODO: move to operator helpers
    _procedure_parameter_pack : $ => seq(
      optional($.field_prefixes),
      alias($._field_identifier_or_poly_type_list, $.names),
      $._t_colon,
      // Variadic type is normally only acceptable for the last
      // parameter, but accepting it for any parameter makes it
      // a slightly simpler grammar.
      choice(
        $.variadic_type,
        $._type_maybe_in_parentheses,
        seq(
          optional($._type_maybe_in_parentheses),
          $._t_eq,
          alias($.rhs_expression, $.default_value),
        ),
      ),
    ),

    field_prefixes : $ => prec.right(repeat1($._field_prefix)),

    // TODO: move to operator helpers
    variadic_type : $ => seq(
      $._t_ellipsis,
      $._type_maybe_in_parentheses,
    ),

    // TODO: move to operator helpers
    procedure_results : $ => seq(
      $._t_arrowright,
      choice(
        alias($._t_not, $.diverging),
        $.type,
        $._procedure_results_in_parens,
      ),
    ),

    _procedure_results_in_parens : $ => seq(
      $._t_openparen,
      optional($._result_field_list),
      $._t_closeparen,
    ),

    // this is what is inside the parentheses of a result, this can
    // be either a list of types, so:
    //
    // type1, type2, type3, …
    //
    // or it can be a list of return value packs, where a return value
    // pack is:
    //
    // name1, name2, name3, …, nameX : type
    //
    // or:
    //
    // name : type = value
    //
    // or:
    //
    // name := value
    //
    // TODO: move to operator helpers
    _result_field_list : $ => choice(
      // type, type, type, …
      $._type_result_field_list,
      // name, name, … : type, name, name, … : type
      //
      // with default values too
      $._name_result_field_list,
    ),

    _type_result_field_list : $ => repeatComma1Trailing($, alias($._type_result_field, $.field)),

    _type_result_field : $ => seq(
      optional($.field_prefixes),
      $._type_maybe_in_parentheses,
    ),

    _name_result_field_list : $ => repeatComma1Trailing($, alias($._result_single_pack, $.field)),

    // TODO: move to operator helpers
    _result_single_pack : $ => seq(
      optional($.field_prefixes),
      alias($._field_identifier_list, $.names),
      $._t_colon,
      choice(
        $._type_maybe_in_parentheses,
        seq(
          optional($._type_maybe_in_parentheses),
          $._t_eq,
          alias($.rhs_expression, $.default_value),
        ),
      ),
    ),

    procedure_group : $ => seq(
      $._kw_proc,
      $._t_openbrace,
      $._group_expression_list_trailing,
      $._t_closebrace,
    ),

    _group_expression_list_trailing : $ => repeatComma1Trailing($, $._group_expression),

    _group_expression : $ => choice(
      $.rhs_expression,
      $.conditional_expression,
    ),

    conditional_expression : $ => seq(
      $.rhs_expression,
      $._kw_where,
      $.rhs_expression,
    ),

    poly_type : $ => prec.right(seq(
      choice(
        seq(
          $._t_dollar,
          $.identifier,
        ),
        alias($._kw_typeid, $.typeid),
      ),
      optional($.specialization),
    )),

    specialization : $ => seq(
      $._t_quo,
      $._type_maybe_in_parentheses,
    ),

    pointer_type : $ => seq(
      $._t_pointer,
      $._type_maybe_in_parentheses,
    ),

    _slicelike_type : $ => choice(
      $.slice_type,
      $.fixed_array_type,
      $.inferred_size_fixed_array_type,
      $.dynamic_array_type,
      $.fixed_capacity_dynamic_array_type,
      $.multi_pointer_type
    ),

    slice_type : $ => seq(
      $._t_openbracket,
      $._t_closebracket,
      $._type_maybe_in_parentheses,
    ),

    fixed_array_type : $ => seq(
      $._t_openbracket,
      $.rhs_expression,
      $._t_closebracket,
      $._type_maybe_in_parentheses,
    ),

    inferred_size_fixed_array_type : $ => seq(
      $._t_openbracket,
      $._t_question,
      $._t_closebracket,
      $._type_maybe_in_parentheses,
    ),

    dynamic_array_type : $ => seq(
      $._t_openbracket,
      $._kw_dynamic,
      $._t_closebracket,
      $._type_maybe_in_parentheses,
    ),

    fixed_capacity_dynamic_array_type : $ => seq(
      $._t_openbracket,
      $._kw_dynamic,
      $._t_semicolon,
      $.rhs_expression,
      $._t_closebracket,
      $._type_maybe_in_parentheses,
    ),

    multi_pointer_type : $ => seq(
      $._t_openbracket,
      $._t_pointer,
      $._t_closebracket,
      $._type_maybe_in_parentheses,
    ),

    map_type : $ => seq(
      $._kw_map,
      $._t_openbracket,
      $.lhs_expression,
      $._t_closebracket,
      $._type_maybe_in_parentheses,
    ),

    matrix_type : $ => seq(
      $._kw_matrix,
      $._t_openbracket,
      $.lhs_expression,
      $._t_comma,
      $.lhs_expression,
      $._t_closebracket,
      $._type_maybe_in_parentheses,
    ),

    bit_field_type : $ => seq(
      $._kw_bit_field,
      $.type,
      //optional($._implicit_semicolon),
      $._t_openbrace,
      optional(alias($._bit_field_fields, $.fields)),
      $._t_closebrace,
    ),

    _bit_field_fields : $ => repeatComma1Trailing($, alias($._bit_field_field, $.field)),

    _bit_field_field : $ => seq(
      $.identifier,
      $._t_colon,
      $._type_maybe_in_parentheses,
      $._t_or,
      // TODO: expr_level -1
      $.lhs_expression_cc,
      optional(alias($.string, $.tag)),
    ),

    enum_type : $ => seq(
      $._kw_enum,
      optional($._type_maybe_in_parentheses),
      //optional($._implicit_semicolon),
      $._t_openbrace,
      optional(alias($._enum_fields, $.fields)),
      $._t_closebrace,
    ),

    // TODO: move to operator helpers
    _enum_fields : $ => repeatComma1Trailing($, alias($._enum_field, $.field)),

    // TODO: move to operator helpers
    _enum_field : $ => seq(
      $.identifier,
      optional(seq(
        $._t_eq,
        $._value,
      )),
    ),

    bit_set_type : $ => seq(
      $._kw_bit_set,
      $._t_openbracket,
      // TODO: allow_range = true
      $.lhs_expression,
      optional(seq(
        $._t_semicolon,
        $._type_maybe_in_parentheses,
      )),
      $._t_closebracket,
    ),

    struct_type : $ => seq(
      $._kw_struct,
      optional(alias($.struct_union_polyparams, $.poly_params)),
      optional($.struct_directives),
      //optional($._implicit_semicolon),
      optional($.where_clauses),
      //optional($._implicit_semicolon),
      $._t_openbrace,
      optional(alias($._struct_field_list, $.fields)),
      $._t_closebrace,
    ),

    struct_directives : $ => repeat1(alias($._struct_directive, $.directive)),

    _struct_directive : $ => choice(
      $._basic_struct_directive,
      $._struct_directive_call,
    ),

    // TODO: move to operator helpers
    _basic_struct_directive : $ => seq(
      $._t_hash,
      $._no_arg_struct_directive_name,
    ),

    // TODO: move to operator helpers
    _struct_directive_call : $ => seq(
      $._t_hash,
      $._struct_directive_name,
      alias($._struct_directive_call_args, $.args),
    ),

    _struct_directive_call_args : $ => seq(
      // TODO: expr_level -1
      $._t_openparen,
      $.rhs_expression_cc,
      $._t_closeparen,
    ),

    _no_arg_struct_directive_name : $ => choice(
      $.d_all_or_none,
      $.d_packed,
      $.d_raw_union,
      $.d_simple,
    ),

    _struct_directive_name : $ => choice(
      $.d_align,
      $.d_min_field_align,
      $.d_max_field_align,
    ),

    // TODO: move to operator helpers
    _struct_field_list : $ => choice(
      $._type_only_struct_field_list,
      $._named_struct_field_list,
    ),

    _type_only_struct_field_list : $ => repeatComma1Trailing($, seq(
      alias($._type_only_struct_field, $.field),
    )),

    _type_only_struct_field : $ => seq(
      optional($.field_prefixes),
      $._type_maybe_in_parentheses,
    ),

    // TODO: move to operator helpers
    _named_struct_field_list : $ => repeatComma1Trailing($, seq(
      alias($._named_struct_field, $.field),
    )),

    _named_struct_field : $ => seq(
      optional($.field_prefixes),
      alias($._field_identifier_list, $.names),
      $._t_colon,
      $._type_maybe_in_parentheses,
      optional(alias($.string, $.tag)),
    ),

    union_type : $ => seq(
      $._kw_union,
      optional(alias($.struct_union_polyparams, $.poly_params)),
      optional($.union_directives),
      //optional($._implicit_semicolon),
      optional($.where_clauses),
      //optional($._implicit_semicolon),
      $._t_openbrace,
      optional(alias($._union_field_list, $.variants)),
      $._t_closebrace,
    ),

    // TODO: move to operator helpers
    struct_union_polyparams : $ => seq(
      $._t_openparen,
      $._struct_union_polyparam_field_list,
      $._t_closeparen,
    ),

    // only "ident, ident : type" list
    //
    // TODO: move to operator helpers
    _struct_union_polyparam_field_list : $ => repeatComma1Trailing($, $._struct_union_polyparam_field_alias),

    // TODO: move to operator helpers
    _struct_union_polyparam_field_alias : $ => alias($._struct_union_polyparam_field, $.field),

    // TODO: move to operator helpers
    _struct_union_polyparam_field : $ => seq(
      optional($.field_prefixes),
      alias($._field_identifier_or_poly_type_list, $.names),
      $._t_colon,
      optional($._type_maybe_in_parentheses),
      optional(seq(
        $._t_eq,
        alias($.rhs_expression, $.default_value),
      )),
    ),

    union_directives : $ => repeat1(alias($._union_directive, $.directive)),

    _union_directive : $ => choice(
      $._basic_union_directive,
      $._union_directive_call,
    ),

    // TODO: move to operator helpers
    _basic_union_directive : $ => seq(
      $._t_hash,
      $._no_arg_union_directive_name,
    ),

    // TODO: move to operator helpers
    _union_directive_call : $ => seq(
      $._t_hash,
      $.d_align,
      alias($._union_directive_call_args, $.args),
    ),

    _union_directive_call_args : $ => seq(
      $._t_openparen,
      $.rhs_expression_cc,
      $._t_closeparen,
    ),

    _no_arg_union_directive_name : $ => choice(
      $.d_no_nil,
      $.d_shared_nil,
    ),

    // TODO: move to operator helpers
    _union_field_list : $ => repeatComma1Trailing($,
      $._type_maybe_in_parentheses,
    ),

    asm_group : $ => seq(
      $._kw_asm,
      $._t_openbrace,
      $._group_expression_list_trailing,
      $._t_closebrace,
    ),

    asm_template : $ => seq(
      $._kw_asm,
      alias($._asm_signature, $.signature),
      optional(alias($._asm_bindings, $.bindings)),
      alias($._asm_instructions, $.instructions),
    ),

    _asm_signature : $ => seq(
      alias($._procedure_parameters, $.parameters),
      optional(alias($.procedure_results, $.results)),
    ),

    _asm_bindings : $ => seq(
      $._t_openbracket,
      repeatCommaTrailing($, $._spec_or_clobber),
      $._t_closebracket,
    ),

    _spec_or_clobber : $ => choice(
      alias($._asm_spec, $.spec),
      alias($._asm_clobber, $.clobber),
    ),

    _asm_spec : $ => seq(
      $.identifier,
      optional(seq(
        $._t_arrowright,
        alias($._asm_tied_name, $.tied_name),
      )),
      optional(seq(
        $._t_colon,
        alias($._type_maybe_in_parentheses, $.register_type),
      )),
      optional(seq(
        $._t_eq,
        alias($._asm_register_or_ident, $.underlying),
      )),
      repeat(alias($._asm_spec_directive, $.directive)),
    ),

    _asm_tied_name : $ => $.identifier,

    _asm_spec_directive : $ => seq(
      $._t_hash,
      $._asm_spec_directive_name,
    ),

    _asm_spec_directive_name : $ => choice(
      $.d_no_init,
    ),

    _asm_clobber : $ => choice(
      alias($._simple_clobber, $.directive),
      $._clobber_with_operand,
    ),

    _simple_clobber : $ => seq(
      $._t_hash,
      $._simple_clobber_name,
    ),

    _simple_clobber_name : $ => choice(
      $.d_align_stack,
      $.d_pure,
      $.d_volatile,
    ),

    _clobber_with_operand : $ => seq(
      alias($._clobber_with_operand_directive, $.directive),
      $._asm_operand,
    ),

    _clobber_with_operand_directive : $ => seq(
      $._t_hash,
      $._clobber_with_operand_name,
    ),

    _clobber_with_operand_name : $ => choice(
      $.d_clobber,
      $.d_preserve,
    ),

    _asm_operand : $ => choice(
      $._asm_label,
      $.identifier,
      $._asm_selector,
      $._asm_register,
      $._asm_index,
      $.integer,
      $.float,
      $.rune,
      $._asm_unary_expression,
      $.parentheses_expression,
    ),

    _asm_selector : $ => alias($.__asm_selector, $.selector),

    __asm_selector : $ => seq(
      $.identifier,
      $._t_period,
      $.identifier,
    ),

    _asm_index : $ => alias($.__asm_index, $.index),

    __asm_index : $ => seq(
      $._asm_register_or_ident,
      $._t_openbracket,
      $._asm_operand,
      $._t_closebracket,
    ),

    _asm_register_or_ident : $ => choice(
      $.identifier,
      $._asm_register,
    ),

    _asm_operand_mo : $ => choice(
      $._asm_label,
      $.identifier,
      $._asm_selector,
      $._asm_register,
      alias($._asm_shift, $.shift),
      $._asm_index,
      $.integer,
      $.float,
      $.rune,
      $._asm_unary_expression,
      $.parentheses_expression,
      alias($._asm_directive_memory_operand, $.memory_operand_with_directive),
      $._asm_memory_operand,
      alias($._asm_register_group, $.register_group),
    ),

    _asm_directive_memory_operand : $ => seq(
      alias($._asm_memory_operand_directive, $.directive),
      $._asm_memory_operand,
    ),

    _asm_memory_operand_directive : $ => seq(
      $._t_hash,
      $._asm_memory_operand_directive_name,
    ),

    _asm_memory_operand_directive_name : $ => choice(
      $.d_post,
      $.d_pre,
    ),

    _asm_shift : $ => seq(
      $._asm_register_or_ident,
      alias($._asm_shift_op, $.op),
      $._asm_operand,
    ),

    _asm_shift_op : $ => choice(
      $._t_mul,
      $._t_shl,
      $._t_shr,
    ),

    _asm_unary_expression : $ => alias($.__asm_unary_expression, $.unary_expression),

    __asm_unary_expression : $ => seq(
      alias($._asm_unary_op, $.op),
      $._asm_operand,
    ),

    _asm_unary_op : $ => choice(
      $._t_add,
      $._t_sub,
      $._t_xor,
    ),

    _asm_label : $ => alias($.__asm_label, $.label),

    __asm_label : $ => seq(
      $._t_period,
      $.identifier,
    ),

    _asm_register : $ => alias($.__asm_register, $.register),

    __asm_register : $ => seq(
      $._t_mod,
      $.identifier,
      optional(seq(
        $._t_period,
        alias($._asm_register_flag, $.flag),
      )),
    ),

    _asm_register_flag : $ => $.identifier,

    _asm_instructions : $ => seq(
      $._t_openbrace,
      repeat($._asm_line),
      $._t_closebrace,
    ),

    _asm_line : $ => choice(
      alias($._asm_instruction, $.instruction),
      alias($._asm_label_declaration, $.label_declaration),
      $._t_semicolon, // empty instruction, basically
    ),

    _asm_instruction : $ => seq(
      choice(
        $.identifier,
        alias($._keyword_as_identifier, $.identifier),
        alias($._asm_directive, $.directive),
      ),
      repeatCommaTrailing($, $._asm_operand_mo),
      $._statement_separator,
    ),

    _asm_label_declaration : $ => seq(
      $._t_period,
      $.identifier,
      $._t_colon,
    ),

    _asm_directive : $ => seq(
      $._t_hash,
      $._asm_directive_name,
    ),

    _asm_directive_name : $ => choice(
      $.d_align,
      $.d_byte,
      $.d_nop,
      $.d_skip,
    ),

    _asm_memory_operand : $ => alias($.__asm_memory_operand, $.memory_operand),

    __asm_memory_operand : $ => seq(
      $._t_openbracket,
      optional(alias($._asm_mo_segment_override, $.segment_override)),
      alias($._asm_mo_terms, $.terms),
      $._t_closebracket,
      optional($._asm_mo_access_width),
    ),

    _asm_mo_segment_override : $ => seq(
      $._asm_register,
      $._t_colon,
    ),

    _asm_mo_terms : $ => repeatSep1($._asm_mo_term, $._asm_mo_term_op),

    _asm_mo_term_op : $ => alias($.__asm_mo_term_op, $.op),

    __asm_mo_term_op : $ => choice(
      $._t_add,
      $._t_sub,
    ),

    _asm_mo_term : $ => choice(
      $._asm_operand,
      alias($._asm_mo_scale, $.scale),
    ),

    _asm_mo_scale : $ => seq(
      $._asm_operand,
      alias($._asm_mo_scale_op, $.op),
      $._asm_operand,
    ),

    _asm_mo_scale_op : $ => choice(
      $._t_mul,
      $._t_shl,
      $._t_shr,
    ),

    _asm_mo_access_width : $ => alias($.__asm_mo_access_width, $.access_width),

    __asm_mo_access_width : $ => seq(
      $._t_colon,
      $._type_maybe_in_parentheses,
    ),

    _asm_register_group : $ => seq(
      $._t_openbrace,
      choice(
        alias($._asm_register_range, $.range),
        alias($._asm_register_list, $.list),
      ),
      $._t_closebrace,
      optional($._asm_mo_access_width),
    ),

    _asm_register_range : $ => seq(
      $._asm_operand,
      alias($._asm_register_range_op, $.op),
      $._asm_operand,
      optional($._t_comma),
    ),

    _asm_register_range_op : $ => choice(
      $._t_rangefull,
      $._t_rangehalf,
    ),

    _asm_register_list : $ => repeatComma1Trailing($, $._asm_operand),

    // atom sub expressions

    call_atom_expression : $ => seq(
      $.atom_expression,
      $._call_paren_part,
    ),

    _call_atom_expression_nlve : $ => alias($.__call_atom_expression_nlve, $.call_atom_expression),

    __call_atom_expression_nlve : $ => seq(
      $.atom_expression_nlve,
      $._call_paren_part,
    ),

    call_selector_atom_expression : $ => seq(
      $.atom_expression,
      $._t_arrowright,
      $.identifier,
    ),

    _call_selector_atom_expression_nlve : $ => alias($.__call_selector_atom_expression_nlve, $.call_selector_atom_expression),

    __call_selector_atom_expression_nlve : $ => seq(
      $.atom_expression_nlve,
      $._t_arrowright,
      $.identifier,
    ),

    selector_atom_expression : $ => seq(
      $.atom_expression,
      $._t_period,
      $.identifier,
    ),

    _selector_atom_expression_nlve : $ => alias($.__selector_atom_expression_nlve, $.selector_atom_expression),

    __selector_atom_expression_nlve : $ => seq(
      $.atom_expression_nlve,
      $._t_period,
      $.identifier,
    ),

    type_assertion_atom_expression : $ => seq(
      $.atom_expression,
      $._type_assertion_part,
    ),

    _type_assertion_atom_expression_nlve : $ => alias($.__type_assertion_atom_expression_nlve, $.type_assertion_atom_expression),

    __type_assertion_atom_expression_nlve : $ => seq(
      $.atom_expression_nlve,
      $._type_assertion_part,
    ),

    // TODO: move to atom expression helpers
    _type_assertion_part : $ => seq(
      $._t_period,
      $._t_openparen,
      $._type_maybe_in_parentheses,
      $._t_closeparen,
    ),

    type_inference_atom_expression : $ => seq(
      $.atom_expression,
      $._t_period,
      $._t_question,
    ),

    _type_inference_atom_expression_nlve : $ => alias($.__type_inference_atom_expression_nlve, $.type_inference_atom_expression),

    __type_inference_atom_expression_nlve : $ => seq(
      $.atom_expression_nlve,
      $._t_period,
      $._t_question,
    ),

    slice_index_atom_expression : $ => seq(
      $.atom_expression,
      $._t_openbracket,
      // TODO: allow_range = false
      $.rhs_expression,
      $._t_closebracket,
    ),

    _slice_index_atom_expression_nlve : $ => alias($.__slice_index_atom_expression_nlve, $.slice_index_atom_expression),

    __slice_index_atom_expression_nlve : $ => seq(
      $.atom_expression_nlve,
      $._t_openbracket,
      // TODO: allow_range = false
      $.rhs_expression,
      $._t_closebracket,
    ),

    matrix_index_atom_expression : $ => seq(
      $.atom_expression,
      $._matrix_index_part,
    ),

    _matrix_index_atom_expression_nlve : $ => alias($.__matrix_index_atom_expression_nlve, $.matrix_index_atom_expression),

    __matrix_index_atom_expression_nlve : $ => seq(
      $.atom_expression_nlve,
      $._matrix_index_part,
    ),

    // TODO: move to atom expression helpers
    _matrix_index_part : $ => seq(
      $._t_openbracket,
      // TODO: allow_range = false
      $.rhs_expression,
      $._t_comma,
      // TODO: allow_range = false
      $.rhs_expression,
      $._t_closebracket,
    ),

    slice_atom_expression : $ => seq(
      $.atom_expression,
      $._slice_part,
    ),

    _slice_atom_expression_nlve : $ => alias($.__slice_atom_expression_nlve, $.slice_atom_expression),

    __slice_atom_expression_nlve : $ => seq(
      $.atom_expression_nlve,
      $._slice_part,
    ),

    // TODO: move to atom expression helpers
    _slice_part : $ => seq(
      $._t_openbracket,
      // TODO: allow_range = false
      optional(alias($.rhs_expression, $.low_bound)),
      $._t_colon,
      // TODO: allow_range = false
      optional(alias($.rhs_expression, $.high_bound)),
      $._t_closebracket,
    ),

    dereference_atom_expression : $ => seq(
      $.atom_expression,
      $._t_pointer
    ),

    _dereference_atom_expression_nlve : $ => alias($.__dereference_atom_expression_nlve, $.dereference_atom_expression),

    __dereference_atom_expression_nlve : $ => seq(
      $.atom_expression_nlve,
      $._t_pointer
    ),

    _or_jump_atom_expression : $ => choice(
      $.or_return_atom_expression,
      $.or_continue_atom_expression,
      $.or_break_atom_expression,
    ),

    _or_jump_atom_expression_nlve : $ => choice(
      $._or_return_atom_expression_nlve,
      $._or_continue_atom_expression_nlve,
      $._or_break_atom_expression_nlve,
    ),

    or_return_atom_expression : $ => seq(
      $.atom_expression,
      $._kw_or_return,
    ),

    _or_return_atom_expression_nlve : $ => alias($.__or_return_atom_expression_nlve, $.or_return_atom_expression),

    __or_return_atom_expression_nlve : $ => seq(
      $.atom_expression_nlve,
      $._kw_or_return,
    ),

    or_continue_atom_expression : $ => seq(
      $.atom_expression,
      $._kw_or_continue,
      optional($.identifier),
    ),

    _or_continue_atom_expression_nlve : $ => alias($.__or_continue_atom_expression_nlve, $.or_continue_atom_expression),

    __or_continue_atom_expression_nlve : $ => seq(
      $.atom_expression_nlve,
      $._kw_or_continue,
      optional($.identifier),
    ),

    or_break_atom_expression : $ => seq(
      $.atom_expression,
      $._kw_or_break,
      optional($.identifier),
    ),

    _or_break_atom_expression_nlve : $ => alias($.__or_break_atom_expression_nlve, $.or_break_atom_expression),

    __or_break_atom_expression_nlve : $ => seq(
      $.atom_expression_nlve,
      $._kw_or_break,
      optional($.identifier),
    ),

    literal_value_atom_expression : $ => seq(
      // not using atom_expression here, Odin parser limits it to literal types
      $._literal_type,
      $.literal_value,
    ),

    _literal_type : $ => choice(
      $._paren_literal_type,
      $._plain_literal_type,
      $.directive_with_literal_type,
    ),

    _plain_literal_type : $ => choice(
      $.identifier,
      $.selector_atom_expression, // type like "package.Some_Type"
      $._slicelike_type,
      $.struct_type,
      $.union_type,
      $.enum_type,
      $.map_type,
      $.bit_set_type,
      $.matrix_type,
      $.call_atom_expression, // type like "Some_Poly_Type(int)"
      $.bit_field_type,
    ),

    _paren_literal_type : $ => seq(
      $._t_openparen,
      $._literal_type,
      $._t_closeparen,
    ),

    directive_with_literal_type : $ => seq(
      alias($._literal_type_directive, $.directive),
      $._plain_literal_type,
    ),

    _literal_type_directive : $ => seq(
      $._t_hash,
      $._literal_type_directive_name,
    ),

    _literal_type_directive_name : $ => choice(
      $.d_column_major,
      $.d_row_major,
      $.d_simd,
      $.d_soa,
      $.d_sparse,
    ),

    // krnowak: helpers for operands
    //
    // TODO: move it to be above atom sub expressions, but below
    // operands

    _field_prefix : $ => choice(
      alias($._kw_using, $.using),
      alias($._field_prefix_directive, $.directive),
    ),

    _field_prefix_directive : $ => seq(
      $._t_hash,
      $._field_prefix_directive_name,
    ),

    _field_prefix_directive_name : $ => choice(
      $.d_by_ptr,
      $.d_any_int,
      $.d_c_vararg,
      $.d_const,
      $.d_no_alias,
      $.d_no_broadcast,
      $.d_soa_split,
      $.d_subtype,
    ),

    //
    // krnowak: types
    //

    // parse_type_or_ident, a subset of atom expression
    type : $ => prec.right(choice(
      $._obvious_type,
      alias($._ternary_type, $.ternary_type),
    )),

    _obvious_type : $ => prec('obvious_type', choice(
      $.identifier,
      $.package_type,
      $.instantiated_type,
      $.instantiated_package_type,
      $.directive_with_type,
      $.procedure_type,
      $.poly_type,
      $.pointer_type,
      $._slicelike_type,
      $.map_type,
      $.matrix_type,
      $.bit_field_type,
      $.enum_type,
      $.bit_set_type,
      $.struct_type,
      $.union_type,
    )),

    package_type : $ => prec('package_type', seq(
      $.identifier,
      $._t_period,
      $.identifier,
    )),

    instantiated_type : $ => prec('instantiated_type', seq(
      $.identifier,
      $._t_openparen,
      $._rhs_expression_list_trailing,
      $._t_closeparen,
    )),

    instantiated_package_type : $ => prec('instantiated_package_type', seq(
      $.identifier,
      $._t_period,
      $.identifier,
      $._t_openparen,
      $._rhs_expression_list_trailing,
      $._t_closeparen,
    )),

    _ternary_type : $ => choice(
      $._paren_ternary_type,
      $.__ternary_type,
    ),

    _paren_ternary_type : $ => seq(
      $._t_openparen,
      $._ternary_type,
      $._t_closeparen,
    ),

    __ternary_type : $ => seq(
      alias($._obvious_type, $.on_true),
      $._kw_when,
      // expr_level > 0
      alias($.rhs_expression, $.cond),
      $._kw_else,
      alias($.type, $.on_false)
    ),

    // parse_type
    _type_maybe_in_parentheses : $ => choice(
      seq(
        $._t_openparen,
        $._type_maybe_in_parentheses,
        $._t_closeparen
      ),
      $.type,
    ),

    // krnowak: values

    literal_value : $ => seq(
      $._t_openbrace,
      // TODO: expr_level = 0
      optional($._value_element_list),
      $._t_closebrace,
    ),

    _value_element_list : $ => repeatComma1Trailing($, $._value_element),

    _value_element : $ => choice(
      $._value,
      $.key_value,
    ),

    key_value : $ => seq(
      $._value,
      $._t_eq,
      $._value,
    ),

    // parse_value
    _value : $ => choice(
      // TODO: allow range = true
      $.rhs_expression,
    ),

    _number : $ => choice(
      $.integer,
      $.float,
      $.imag,
    ),

    // krnowak: lists

    _lhs_expression_list : $ => repeatComma1($, $.lhs_expression),

    _lhs_expression_cc_list : $ => repeatComma1($, $.lhs_expression_cc),

    _lhs_expression_cc_nie_list : $ => repeatComma1($, $.lhs_expression_cc_nie),

    _rhs_expression_list : $ => repeatComma1($, $.rhs_expression),

    _rhs_expression_list_trailing : $ => repeatComma1Trailing($, $.rhs_expression),

    _rhs_expression_cc_list : $ => repeatComma1($, $.rhs_expression_cc),

    _rhs_expression_cc_nie_list : $ => repeatComma1($, $.rhs_expression_cc_nie),

    _identifier_list : $ => repeatComma1($, $.identifier),

    _field_identifier_list : $ => repeatSep1(
      $.identifier,
      $._field_identifier_list_sep
    ),

    _field_identifier_or_poly_type_list : $ => repeatSep1(
      $._identifier_or_poly_type,
      $._field_identifier_list_sep
    ),

    _identifier_or_poly_type : $ => choice(
      $.identifier,
      $.poly_type,
    ),

    _field_identifier_list_sep : $ => seq(
      $._t_comma,
      optional($.field_prefixes),
    ),

    // krnowak: misc

    _call_paren_part : $ => seq(
      $._t_openparen,
      optional($._call_arg_list),
      $._t_closeparen,
    ),

    _call_arg_list : $ => repeatComma1Trailing($, $._call_arg),

    _call_arg : $ => choice(
      seq(
        optional($._t_ellipsis),
        // TODO: expr_level = 0
        $.rhs_expression,
      ),
      seq(
        $.identifier,
        optional(seq(
          $._t_eq,
          $._value,
        )),
      ),
    ),

    _statement_separator : $ => choice(
      $._t_semicolon,
      $._implicit_semicolon,
      $._wide_implicit_semicolon,
    ),

    comment : $ => choice(
      $._ml_comment,
      $._sl_comment,
    ),

    string : $ => choice(
      $._d_string,
      $._bt_string,
      $._t_d_string,
      $._t_bt_string,
    ),

    rune : $ => seq(
      alias($._rune_quote, $.open),
      optional($._inside_string),
      alias($._rune_quote, $.close),
    ),

    _d_string : $ => seq(
      alias($._single_double_quote, $.open),
      optional($._inside_string),
      alias($._single_double_quote, $.close),
    ),

    _bt_string : $ => seq(
      alias($._single_backtick, $.open),
      optional($._inside_string),
      alias($._single_backtick, $.close),
    ),

    _t_d_string : $ => seq(
      alias($._triple_double_quote, $.open),
      optional($._inside_string),
      alias($._triple_double_quote, $.close),
    ),

    _t_bt_string : $ => seq(
      alias($._triple_backtick, $.open),
      optional($._inside_string),
      alias($._triple_backtick, $.close),
    ),

    _inside_string : $ => repeat1(choice(
      $.string_content,
      $.escape_sequence,
    )),


    _kw_break : $ => alias($.__kw_break, 'break'),
    _kw_context : $ => alias($.__kw_context, 'context'),
    _kw_continue : $ => alias($.__kw_continue, 'continue'),
    _kw_fallthrough : $ => alias($.__kw_fallthrough, 'fallthrough'),
    _kw_or_break : $ => alias($.__kw_or_break, 'or_break'),
    _kw_or_continue : $ => alias($.__kw_or_continue, 'or_continue'),
    _kw_or_return : $ => alias($.__kw_or_return, 'or_return'),
    _kw_return : $ => alias($.__kw_return, 'return'),
    _kw_typeid : $ => alias($.__kw_typeid, 'typeid'),
    _kw_asm : $ => alias($.__kw_asm, 'asm'),
    _kw_auto_cast : $ => alias($.__kw_auto_cast, 'auto_cast'),
    _kw_bit_field : $ => alias($.__kw_bit_field, 'bit_field'),
    _kw_bit_set : $ => alias($.__kw_bit_set, 'bit_set'),
    _kw_case : $ => alias($.__kw_case, 'case'),
    _kw_cast : $ => alias($.__kw_cast, 'cast'),
    _kw_defer : $ => alias($.__kw_defer, 'defer'),
    _kw_distinct : $ => alias($.__kw_distinct, 'distinct'),
    _kw_do : $ => alias($.__kw_do, 'do'),
    _kw_dynamic : $ => alias($.__kw_dynamic, 'dynamic'),
    _kw_else : $ => alias($.__kw_else, 'else'),
    _kw_enum : $ => alias($.__kw_enum, 'enum'),
    _kw_for : $ => alias($.__kw_for, 'for'),
    _kw_foreign : $ => alias($.__kw_foreign, 'foreign'),
    _kw_if : $ => alias($.__kw_if, 'if'),
    _kw_import : $ => alias($.__kw_import, 'import'),
    _kw_in : $ => alias($.__kw_in, 'in'),
    _kw_map : $ => alias($.__kw_map, 'map'),
    _kw_matrix : $ => alias($.__kw_matrix, 'matrix'),
    _kw_not_in : $ => alias($.__kw_not_in, 'not_in'),
    _kw_or_else : $ => alias($.__kw_or_else, 'or_else'),
    _kw_package : $ => alias($.__kw_package, 'package'),
    _kw_proc : $ => alias($.__kw_proc, 'proc'),
    _kw_struct : $ => alias($.__kw_struct, 'struct'),
    _kw_switch : $ => alias($.__kw_switch, 'switch'),
    _kw_transmute : $ => alias($.__kw_transmute, 'transmute'),
    _kw_union : $ => alias($.__kw_union, 'union'),
    _kw_using : $ => alias($.__kw_using, 'using'),
    _kw_when : $ => alias($.__kw_when, 'when'),
    _kw_where : $ => alias($.__kw_where, 'where'),

    _t_question : $ => alias($.__t_question, '?'),
    _t_pointer : $ => alias($.__t_pointer, '^'),
    _t_closeparen : $ => alias($.__t_closeparen, ')'),
    _t_closebracket : $ => alias($.__t_closebracket, ']'),
    _t_closebrace : $ => alias($.__t_closebrace, '}'),
    _t_not : $ => alias($.__t_not, '!'),
    _t_uninit : $ => alias($.__t_uninit, '---'),
    _t_add : $ => alias($.__t_add, '+'),
    _t_addeq : $ => alias($.__t_addeq, '+='),
    _t_and : $ => alias($.__t_and, '&'),
    _t_andeq : $ => alias($.__t_andeq, '&='),
    _t_andnot : $ => alias($.__t_andnot, '&~'),
    _t_andnoteq : $ => alias($.__t_andnoteq, '&~='),
    _t_arrowright : $ => alias($.__t_arrowright, '->'),
    _t_at : $ => alias($.__t_at, '@'),
    _t_cmpand : $ => alias($.__t_cmpand, '&&'),
    _t_cmpandeq : $ => alias($.__t_cmpandeq, '&&='),
    _t_cmpeq : $ => alias($.__t_cmpeq, '=='),
    _t_cmpor : $ => alias($.__t_cmpor, '||'),
    _t_cmporeq : $ => alias($.__t_cmporeq, '||='),
    _t_colon : $ => alias($.__t_colon, ':'),
    _t_comma : $ => alias($.__t_comma, ','),
    _t_dollar : $ => alias($.__t_dollar, '$'),
    _t_ellipsis : $ => alias($.__t_ellipsis, '..'),
    _t_eq : $ => alias($.__t_eq, '='),
    _t_gt : $ => alias($.__t_gt, '>'),
    _t_gteq : $ => alias($.__t_gteq, '>='),
    _t_hash : $ => alias($.__t_hash, '#'),
    _t_lt : $ => alias($.__t_lt, '<'),
    _t_lteq : $ => alias($.__t_lteq, '<='),
    _t_mod : $ => alias($.__t_mod, '%'),
    _t_modeq : $ => alias($.__t_modeq, '%='),
    _t_modmod : $ => alias($.__t_modmod, '%%'),
    _t_modmodeq : $ => alias($.__t_modmodeq, '%%='),
    _t_mul : $ => alias($.__t_mul, '*'),
    _t_muleq : $ => alias($.__t_muleq, '*='),
    _t_mulmul : $ => alias($.__t_mulmul, '**'),
    _t_noteq : $ => alias($.__t_noteq, '!='),
    _t_openbrace : $ => alias($.__t_openbrace, '{'),
    _t_openbracket : $ => alias($.__t_openbracket, '['),
    _t_openparen : $ => alias($.__t_openparen, '('),
    _t_or : $ => alias($.__t_or, '|'),
    _t_oreq : $ => alias($.__t_oreq, '|='),
    _t_period : $ => alias($.__t_period, '.'),
    _t_quo : $ => alias($.__t_quo, '/'),
    _t_quoeq : $ => alias($.__t_quoeq, '/='),
    _t_rangefull : $ => alias($.__t_rangefull, '..='),
    _t_rangehalf : $ => alias($.__t_rangehalf, '..<'),
    _t_semicolon : $ => alias($.__t_semicolon, ';'),
    _t_shl : $ => alias($.__t_shl, '<<'),
    _t_shleq : $ => alias($.__t_shleq, '<<='),
    _t_shr : $ => alias($.__t_shr, '>>'),
    _t_shreq : $ => alias($.__t_shreq, '>>='),
    _t_sub : $ => alias($.__t_sub, '-'),
    _t_subeq : $ => alias($.__t_subeq, '-='),
    _t_xor : $ => alias($.__t_xor, '~'),
    _t_xoreq : $ => alias($.__t_xoreq, '~='),


  }
});

function repeatComma1Trailing(dollar, rule) {
  return repeatSep1Trailing(
    rule,
    dollar._t_comma,
    dollar._t_comma,
  );
}

function repeatCommaTrailing(dollar, rule) {
  return repeatSepTrailing(
    rule,
    dollar._t_comma,
    dollar._t_comma,
  );
}

function repeatComma1(dollar, rule) {
  return repeatSep1(
    rule,
    dollar._t_comma,
  );
}

function repeatComma(dollar, rule) {
  return repeatSep(
    rule,
    dollar._t_comma,
  );
}

function repeatSepTrailing(rule, separator_rule, trailing_separator_rule) {
  return optional(repeatSep1Trailing(rule, separator_rule, trailing_separator_rule));
}

function repeatSep1Trailing(rule, separator_rule, trailing_separator_rule) {
  return seq(
    rule,
    repeat(seq(separator_rule, rule)),
    optional(trailing_separator_rule),
  );
}

function repeatSep(rule, separator_rule) {
  return optional(repeatSep1(rule, separator_rule));
}

function repeatSep1(rule, separator_rule) {
  return seq(
    rule,
    repeat(seq(separator_rule, rule)),
  );
}

function binOpPrecs(dollar, flags) {
  var bin_op_precs = [
    // ellipsis is never a valid operator
    //
    // we could make range operators optional, but it's so viral it's
    // a pita - basically would need to fork all the expressions, even
    // atom ones, so the parentheses_expression would keep the "no
    // range operators" flag.
    [dollar._t_rangefull, 2],
    [dollar._t_rangehalf, 2],
    [dollar._kw_or_else, 1],
    [dollar._t_add, 6],
    [dollar._t_and, 7],
    [dollar._t_andnot, 7],
    [dollar._t_cmpand, 4],
    [dollar._t_cmpeq, 5],
    [dollar._t_noteq, 5],
    [dollar._t_cmpor, 3],
    [dollar._t_gt, 5],
    [dollar._t_gteq, 5],
    [dollar._t_lt, 5],
    [dollar._t_lteq, 5],
    [dollar._t_mod, 7],
    [dollar._t_modmod, 7],
    [dollar._t_mul, 7],
    [dollar._t_or, 6],
    [dollar._t_quo, 7],
    [dollar._t_shl, 7],
    [dollar._t_shr, 7],
    [dollar._t_sub, 6],
    [dollar._t_xor, 6],
  ];
  if ((flags & NO_IN_OPERATORS) == 0) {
    bin_op_precs.push(
      [dollar._kw_in, 6],
      [dollar._kw_not_in, 6],
    );
  }
  return bin_op_precs;
}
