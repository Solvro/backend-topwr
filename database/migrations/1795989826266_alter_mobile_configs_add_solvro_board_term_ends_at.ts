import { BaseSchema } from "@adonisjs/lucid/schema";

export default class extends BaseSchema {
  protected tableName = "mobile_configs";

  async up() {
    this.schema.alterTable(this.tableName, (table) => {
      table
        .timestamp("solvro_board_term_ends_at")
        .nullable()
        .defaultTo("2027-03-31T23:59:59+02:00");
    });
  }

  async down() {
    this.schema.alterTable(this.tableName, (table) => {
      table.dropColumn("solvro_board_term_ends_at");
    });
  }
}
