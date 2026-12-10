`default_nettype none

module tang_vcpu (
    input wire clk,
    output wire[5:0] led
);

    reg[6:0] cycle = 0;
    reg[7:0] load_data;
    wire[7:0] cpu_out, cpu_status;

    wire rst_n = cycle >= 7'd8;
    wire load = rst_n && cycle < 7'd64;
    wire strobe = load && cycle[2:0] >= 3'd2 && cycle[2:0] < 3'd6;

    always @(posedge clk) begin
        if(cycle < 7'd100) cycle <= cycle + 7'd1;
    end

    // LD #7, ADD #5, ST [FF], HLT
    always @(*) begin
        case(cycle[5:3])
            3'd1: load_data = 8'h04;
            3'd2: load_data = 8'h07;
            3'd3: load_data = 8'h08;
            3'd4: load_data = 8'h05;
            3'd5: load_data = 8'h25;
            3'd6: load_data = 8'hFF;
            default: load_data = 8'h00;
        endcase
    end

    tt_um_vuktacic_vcpu cpu (
        .clk(clk),
        .rst_n(rst_n),
        .ena(1'b1),
        .ui_in(load_data),
        .uio_in({5'b00000, strobe, 1'b0, load}),
        .uo_out(cpu_out),
        .uio_out(cpu_status),
        .uio_oe()
    );

    // LEDs are active low. Show 001100 for pass and all six lit for failure.
    assign led = (cycle < 7'd100) ? 6'b111111
    : (cpu_status[7] && cpu_out == 8'd12) ? ~cpu_out[5:0] : 6'b000000;

endmodule
