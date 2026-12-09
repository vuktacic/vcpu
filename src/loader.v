module loader (
    input wire clk,
    input wire reset_n,
    input wire load,
    input wire strobe,
    input wire dump,

    output wire we,
    output reg[4:0] addr,
    output wire loading,
    output wire active,
    output wire load_exit,
    output wire dump_exit
);

    reg load_flop_m, dump_flop_m, strobe_flop_m;
    reg load_flop, dump_flop, strobe_flop;
    reg load_prev, dump_prev, strobe_prev;
    wire load_rise, dump_rise, strobe_rise, load_fall, dump_fall, strobe_fall;

    always @(posedge clk) begin
        if(!reset_n) begin
            load_flop_m <= 0;
            dump_flop_m <= 0;
            strobe_flop_m <= 0;
            load_flop <= 0;
            dump_flop <= 0;
            strobe_flop <= 0;
            load_prev <= 0;
            dump_prev <= 0;
            strobe_prev <= 0;
        end else begin
            load_flop_m <= load;
            dump_flop_m <= dump;
            strobe_flop_m <= strobe;
            load_flop <= load_flop_m;
            dump_flop <= dump_flop_m;
            strobe_flop <= strobe_flop_m;

            load_prev <= load_flop;
            dump_prev <= dump_flop;
            strobe_prev <= strobe_flop;
        end
    end

    assign load_rise = load_flop & ~load_prev;
    assign dump_rise = dump_flop & ~dump_prev;
    assign strobe_rise = strobe_flop & ~strobe_prev;
    assign load_fall = ~load_flop & load_prev;
    assign dump_fall = ~dump_flop & dump_prev;
    assign strobe_fall = ~strobe_flop & strobe_prev;

    assign load_exit = load_fall;
    assign dump_exit = dump_fall & ~load_flop;


    always @(posedge clk) begin
        if(!reset_n) begin
            addr <= 0;
        end else if(load_rise || dump_rise) begin
            addr <= 0;
        end else if(strobe_rise && active) begin
            addr <= addr + 5'd1;
        end
        // else: hold
    end

    assign loading = load_flop;
    assign active = load_flop | dump_flop;
    assign we = load_flop & strobe_rise;


endmodule
