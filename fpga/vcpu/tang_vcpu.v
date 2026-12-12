`default_nettype none

module tang_vcpu #(
    parameter REPORT_CYCLES = 2700000,
    parameter STEP_MODE = 0
)(
    input wire clk,
    output wire[5:0] led,
    input wire uart_rx,
    output wire uart_tx
);

    localparam CLOCK_HZ = 27000000;
    localparam BAUD = 115200;
    localparam RAM_BYTES = 32;
    localparam RESET_CYCLES = 8;
    localparam LOAD_START = 16;
    localparam BYTE_CYCLES = 8;
    localparam STROBE_START = 2;
    localparam STROBE_END = 6;
    localparam RUN_START = LOAD_START + RAM_BYTES * BYTE_CYCLES;
    // allow the LOAD synchronizer and FSM to finish before the first step
    localparam LOAD_EXIT_CYCLES = 3;
    localparam BOOT_DONE = STEP_MODE ? RUN_START + LOAD_EXIT_CYCLES : RUN_START;
    localparam BOOT_WIDTH = $clog2(BOOT_DONE + 1);
    localparam ADDR_WIDTH = $clog2(RAM_BYTES);
    localparam BYTE_WIDTH = $clog2(BYTE_CYCLES);
    localparam OFFSET_WIDTH = ADDR_WIDTH + BYTE_WIDTH;

    reg[BOOT_WIDTH-1:0] cycle = 0;
    reg[7:0] rom[0:RAM_BYTES-1];
    wire[7:0] cpu_in, cpu_out, uart_data, _unused_oe;
    wire received, cpu_clk, boot_tick, step_active;
    wire[2:0] cpu_state;
    wire[15:0] steps;
    wire[3:0] pc;
    wire[2:0] _unused_status;
    wire halt;

    wire rst_n = cycle >= RESET_CYCLES;
    wire ready = cycle == BOOT_DONE;
    wire load = rst_n && cycle < RUN_START;
    wire[OFFSET_WIDTH-1:0] offset = cycle[OFFSET_WIDTH-1:0] - OFFSET_WIDTH'(LOAD_START);
    wire[ADDR_WIDTH-1:0] addr = offset[OFFSET_WIDTH-1:BYTE_WIDTH];
    wire[BYTE_WIDTH-1:0] phase = offset[BYTE_WIDTH-1:0];
    wire strobe = load && cycle >= LOAD_START && phase >= STROBE_START && phase < STROBE_END;

    initial $readmemh("program.hex", rom);

    // Synthesis connects this wire after flattening the FPGA design.
`ifndef SYNTHESIS
    assign cpu_state = cpu.fsm_inst.state;
`endif

    always @(posedge clk) begin
        if(!ready && boot_tick) cycle <= cycle + 1'b1;
    end

    generate
        if(STEP_MODE) begin : manual_clock
            localparam[2:0] EXEC = 3'b100; // matches the CPU FSM
            reg clock_high = 0;
            reg stepping = 0;
            reg input_next = 0;
            reg[7:0] input_value = 0;
            reg[15:0] step_count = 0;
            wire step_request = received && !input_next && uart_data == "S" && !halt;
            wire step_tick = !clock_high && step_active;
            wire instruction_end = cpu_state == EXEC;

            // generate a full pulse, then update the boot signals on its falling edge
            always @(posedge clk) begin
                clock_high <= (!clock_high && !ready) || step_tick;
                if(step_tick) begin
                    stepping <= !instruction_end;
                    if(instruction_end) step_count <= step_count + 1'b1;
                end
                if(received) begin
                    if(input_next) begin
                        input_value <= uart_data;
                        input_next <= 0;
                    end else if(uart_data == "I") input_next <= 1;
                end
            end

            assign cpu_clk = clock_high;
            assign boot_tick = clock_high;
            assign step_active = stepping || step_request;
            assign cpu_in = input_value;
            assign steps = step_count;
        end else begin : normal_clock
            assign cpu_clk = clk;
            assign boot_tick = 1;
            assign step_active = 0;
            assign cpu_in = uart_data;
            assign steps = 0;
        end
    endgenerate

    tt_um_vuktacic_vcpu cpu (
        .clk(cpu_clk),
        .rst_n(rst_n),
        .ena(1'b1),
        .ui_in(load ? rom[addr] : cpu_in),
        .uio_in({5'b00000, strobe, 1'b0, load}),
        .uo_out(cpu_out),
        .uio_out({halt, pc, _unused_status}),
        .uio_oe(_unused_oe)
    );

    uart_input #(
        .CLOCK_HZ(CLOCK_HZ),
        .BAUD(BAUD)
    ) input_port (
        .clk(clk),
        .enable(ready),
        .rx(uart_rx),
        .value(uart_data),
        .received(received)
    );

    uart_status #(
        .CLOCK_HZ(CLOCK_HZ),
        .BAUD(BAUD),
        .REPORT_CYCLES(REPORT_CYCLES),
        .STEP_MODE(STEP_MODE)
    ) monitor (
        .clk(clk),
        .enable(ready && !step_active),
        .value(cpu_out),
        .pc(pc),
        .halt(halt),
        .steps(steps),
        .tx(uart_tx)
    );

    // The six active-low LEDs display the low six output bits.
    assign led = ready ? ~cpu_out[5:0] : 6'b111111;

endmodule
