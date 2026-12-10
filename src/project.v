/*
 * Copyright (c) 2026 Vuk Tacic
 * SPDX-License-Identifier: Apache-2.0
 */

`default_nettype none

module tt_um_vuktacic_vcpu (
    input  wire [7:0] ui_in,    // Dedicated inputs
    output wire [7:0] uo_out,   // Dedicated outputs
    input  wire [7:0] uio_in,   // IOs: Input path
    output wire [7:0] uio_out,  // IOs: Output path
    output wire [7:0] uio_oe,   // IOs: Enable path (active high: 0=input, 1=output)
    input  wire       ena,      // always 1 when the design is powered, so you can ignore it
    input  wire       clk,      // clock
    input  wire       rst_n     // reset_n - low to reset
);

  // List all unused inputs to prevent warnings
  wire _unused = &{ena, uio_in[7:3], 1'b0};

  localparam WIDTH = 8;

  // loader
  wire loader_we;
  wire loader_re;
  wire[4:0] loader_addr;
  wire loader_loading;
  wire loader_active;
  wire loader_load_exit;
  wire loader_dump_exit;

  // mem
  wire[WIDTH-1:0] mem_data_out;

  // fsm
  wire fsm_clear;
  wire fsm_load_a;
  wire fsm_load_b;
  wire fsm_load_z;
  wire fsm_load_c;
  wire fsm_b_inc;
  wire fsm_b_dec;
  wire fsm_load_pc;
  wire fsm_pc_inc;
  wire fsm_we;
  wire[1:0] fsm_addr_sel;
  wire fsm_halt;
  wire[WIDTH-1:0] fsm_op;
  wire[3:0] fsm_alu_op;
  wire fsm_b_sel;
  wire fsm_pc_sel;
  wire[1:0] fsm_alu_b_sel;

  // regs
  wire[WIDTH-1:0] regs_a_out;
  wire[WIDTH-1:0] regs_b_out;
  wire regs_z_out;
  wire regs_c_out;

  // pc
  wire[WIDTH-1:0] pc_out;

  // alu
  wire[WIDTH-1:0] alu_out;
  wire alu_zero;
  wire alu_carry;

  // internal
  wire[7:0] cpu_addr, read_data, alu_b, b_in, pc_in;
  reg[7:0] last_addr, out_reg, dump_reg;

  // assign

  assign cpu_addr = (fsm_addr_sel == 2'b00) ? pc_out
  : (fsm_addr_sel == 2'b01) ? fsm_op : regs_b_out;

  assign read_data = (last_addr == 8'hFE) ? ui_in
  : (last_addr == 8'hFF) ? out_reg
  : (last_addr < 8'h20) ? mem_data_out : 8'h00;

  assign alu_b = (fsm_alu_b_sel == 2'b00) ? fsm_op
  : (fsm_alu_b_sel == 2'b01 || fsm_alu_b_sel == 2'b11) ? read_data : regs_b_out;

  assign b_in = (fsm_b_sel) ? pc_out : regs_a_out;
  assign pc_in = (fsm_pc_sel) ? regs_b_out : fsm_op;

  // always
  always @(posedge clk) begin
    if(!rst_n) begin
      last_addr <= 0;
      out_reg <= 0;
      dump_reg <= 0;
    end else begin
      last_addr <= cpu_addr;
      if(fsm_we && cpu_addr == 8'hFF) out_reg <= regs_a_out;
      if(loader_re) dump_reg <= mem_data_out;
    end
  end


  loader loader_inst (
    .clk(clk),
    .reset_n(rst_n),
    .load(uio_in[0]),
    .dump(uio_in[1]),
    .strobe(uio_in[2]),

    .we(loader_we),
    .re(loader_re),
    .addr(loader_addr),
    .loading(loader_loading),
    .active(loader_active),
    .load_exit(loader_load_exit),
    .dump_exit(loader_dump_exit)
  );

  mem mem_inst (
    .clk(clk),
    .we(loader_active ? loader_we : (fsm_we && cpu_addr < 8'h20)),
    .addr(loader_active ? {3'b0, loader_addr} : cpu_addr),
    .data_in(loader_active ? ui_in : regs_a_out),

    .data_out(mem_data_out)
  );

  fsm fsm_inst (
    .clk(clk),
    .reset_n(rst_n),
    .mem_data(read_data),
    .z_flag(regs_z_out),
    .c_flag(regs_c_out),
    .load_exit(loader_load_exit),
    .dump_exit(loader_dump_exit),
    .active(loader_active),

    .clear(fsm_clear),
    .load_a(fsm_load_a),
    .load_b(fsm_load_b),
    .load_z(fsm_load_z),
    .load_c(fsm_load_c),
    .b_inc(fsm_b_inc),
    .b_dec(fsm_b_dec),
    .load_pc(fsm_load_pc),
    .pc_inc(fsm_pc_inc),
    .we(fsm_we),
    .addr_sel(fsm_addr_sel),
    .halt(fsm_halt),
    .op(fsm_op),
    .alu_op(fsm_alu_op),
    .b_sel(fsm_b_sel),
    .pc_sel(fsm_pc_sel),
    .alu_b_sel(fsm_alu_b_sel)
  );

  regs regs_inst (
    .clk(clk),
    .reset_n(rst_n),
    .clear(fsm_clear),
    .load_a(fsm_load_a),
    .load_b(fsm_load_b),
    .load_z(fsm_load_z),
    .load_c(fsm_load_c),
    .a_in(alu_out),
    .b_in(b_in),
    .b_inc(fsm_b_inc),
    .b_dec(fsm_b_dec),
    .z_in(alu_zero),
    .c_in(alu_carry),

    .a_out(regs_a_out),
    .b_out(regs_b_out),
    .z_out(regs_z_out),
    .c_out(regs_c_out)
  );

  pc pc_inst (
    .clk(clk),
    .reset_n(rst_n),
    .clear(fsm_clear),
    .load_pc(fsm_load_pc),
    .pc_inc(fsm_pc_inc),
    .pc_in(pc_in),

    .pc_out(pc_out)
  );

  alu alu_inst (
    .a(regs_a_out),
    .b(alu_b),
    .op(fsm_alu_op),

    .result(alu_out),
    .zero(alu_zero),
    .carry(alu_carry)
  );

  assign uo_out = loader_loading ? ui_in
  : loader_active ? dump_reg : out_reg;

  assign uio_out = {fsm_halt, pc_out[3:0], 3'b000};
  assign uio_oe = 8'b1111_1000;
endmodule
